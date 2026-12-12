package app.typebridge;

import android.media.*;
import android.test.InstrumentationTestCase;
import org.json.*;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;

@SuppressWarnings("deprecation")
public final class LongRecordingTest extends InstrumentationTestCase {
    public void testOnlyTwoContinuousMinutesOfNearSilenceStopRecording() {
        SilenceTimer timer=new SilenceTimer(); timer.reset(0);
        assertFalse(timer.observe(60_001,0)); assertFalse(timer.observe(119_999,0));
        assertTrue(timer.observe(120_000,0));
        timer.reset(0); assertFalse(timer.observe(119_999,1000));
        assertFalse(timer.observe(239_998,0)); assertTrue(timer.observe(239_999,0));
        timer.reset(0);
        for(long now=0;now<36_000_000;now+=60_000) assertFalse(timer.observe(now,1000));
        timer.reset(0); assertFalse(timer.observe(120_001,-1)); assertFalse(timer.observe(180_001,0));
    }
    public void testLongAudioExceedingOldUploadLimitSplitsWithoutReencoding() throws Exception {
        File source=syntheticAudio(getInstrumentation().getTargetContext().getCacheDir(),1200,9*1024*1024);
        assertTrue("Source crosses the old 8 MiB upload limit",source.length()>8*1024*1024);
        long sourceDuration=duration(source); assertTrue(sourceDuration>19*60_000_000L);
        List<File> parts=AudioSegments.split(source);
        assertTrue(parts.size()>12);
        long total=0;
        for(File part:parts) {
            assertTrue(part.length()>0); assertTrue(part.length()<8*1024*1024);
            long span=duration(part); assertTrue("Each request stays short",span<=91_000_000); total+=span;
            MediaExtractor extractor=new MediaExtractor();
            try { extractor.setDataSource(part.getAbsolutePath()); assertEquals("audio/mp4a-latm",extractor.getTrackFormat(0).getString(MediaFormat.KEY_MIME)); }
            finally { extractor.release(); }
        }
        assertTrue("All source time is covered",total-(parts.size()-1)*AudioSegments.OVERLAP_MICROS>=sourceDuration-500_000);
        assertEquals(parts,AudioSegments.split(source));
        List<File> trimmed=AudioSegments.split(new AudioCapture.Recording(source,sourceDuration,120_000_000),AudioSegments.PART_MICROS);
        assertTrue("Trailing silence does not become extra ASR requests",trimmed.size()<parts.size());
    }
    public void testNoPartsCannotReportSuccessfulTranscription() throws Exception {
        try {
            RecordingTranscriber.run(Collections.emptyList(), UUID.randomUUID().toString(),
                (audio, id) -> { throw new AssertionError("No audio must not reach the transcriber"); },
                (done, total) -> fail("No audio must not report progress or completion"));
            fail("No audio must fail explicitly");
        } catch (AudioSegments.NoRecordedAudio expected) { }
    }
    public void testRetryResumesOnlyFailedPartsAndCombinesOneTranscript() throws Exception {
        List<File> parts=new ArrayList<>();
        for(int i=0;i<3;i++) parts.add(File.createTempFile("part-test-",".m4a",getInstrumentation().getTargetContext().getCacheDir()));
        int[] calls={0,0,0}; List<String> failedIds=new ArrayList<>();
        RecordingTranscriber.PartRequest request=(audio,id)->{
            int i=parts.indexOf(audio); calls[i]++;
            if(i==1) { failedIds.add(id); if(calls[i]==1)throw new IOException("ALL_PROVIDERS_FAILED"); }
            String[] outputs={"First part with shared words.","shared words. The second part ends here.","ends here. The recording is complete."};
            return result(outputs[i]);
        };
        String id=UUID.randomUUID().toString();
        try { RecordingTranscriber.run(parts,id,request,(done,total)->{}); fail("A failed part must not become a completed transcript"); }
        catch(IOException expected) { assertEquals("ALL_PROVIDERS_FAILED",expected.getMessage()); }
        JSONObject combined=RecordingTranscriber.run(parts,id,request,(done,total)->{});
        assertEquals(1,calls[0]); assertEquals(2,calls[1]); assertEquals(1,calls[2]);
        assertFalse(failedIds.get(0).equals(failedIds.get(1)));
        assertEquals("First part with shared words. The second part ends here. The recording is complete.",combined.getString("output"));
        RecordingTranscriber.run(parts,id,(audio,partId)->{throw new AssertionError("Completed parts must be cached");},(done,total)->{});
        assertEquals("שלום לך עולם. ממשיכים לדבר",RecordingTranscriber.join("שלום לך עולם.","לך עולם. ממשיכים לדבר"));
        assertEquals("yes\n\nyes again",RecordingTranscriber.join("yes","yes again"));
    }
    private static JSONObject result(String text) throws Exception {
        return new JSONObject().put("transcript",text).put("output",text).put("transformed",true).put("needsReview",false);
    }

    // Write exactly the pre-upgrade sidecar schema, including an outstanding request
    // whose ID may already have been rotated after a confirmed provider failure.
    static void legacyState(File part, String operation, String partId, String paidOutput) throws Exception {
        JSONObject state = new JSONObject().put("id", partId);
        if (paidOutput != null) state.put("result", result(paidOutput));
        File file = new File(part.getParentFile(), part.getName() + "." + operation + ".result.json");
        Files.write(file.toPath(), state.toString().getBytes(StandardCharsets.UTF_8));
    }

    public void testUpgradeResumesAmbiguousMiddleWithItsExactPayloadAndId() throws Exception {
        File source = syntheticAudio(getInstrumentation().getTargetContext().getCacheDir(), 12, 0);
        long span = 6_000_000, trim = 1_000_000;
        List<File> old = AudioSegments.split(new AudioCapture.Recording(source, duration(source), trim), span);
        List<File> full = AudioSegments.split(new AudioCapture.Recording(source, 0, trim), span);
        assertEquals(3, old.size()); assertEquals(3, full.size());
        String operation = "legacy-middle-operation", middleId = "saved-middle-retry-id";
        // Force a container difference without relying on muxer timestamps or changing any AAC frames.
        try (DataOutputStream out = new DataOutputStream(new FileOutputStream(old.get(1), true))) {
            out.writeInt(12); out.writeBytes("free"); out.writeInt(17);
        }
        byte[] middle = Files.readAllBytes(old.get(1).toPath());
        assertFalse(Arrays.equals(middle, Files.readAllBytes(full.get(1).toPath())));
        legacyState(old.get(0), operation, operation + "-part-0", "Paid prefix.");
        legacyState(old.get(1), operation, middleId, null);
        // An interrupted untrimmed attempt must not hide a verified, already paid result.
        legacyState(full.get(0), operation + "-untrimmed", "outstanding-prefix-id", null);

        File oldDir = old.get(0).getParentFile();
        List<String> calls = new ArrayList<>();
        RecordingTranscriber.PartRequest request = (audio, id) -> {
            calls.add(id);
            if (calls.size() <= 2) {
                assertEquals(middleId, id);
                assertTrue(Arrays.equals(middle, Files.readAllBytes(audio.toPath())));
                if (calls.size() == 1) throw new IOException("response lost");
                return result("Recovered middle.");
            }
            assertEquals(full.get(2), audio);
            assertFalse((operation + "-part-2").equals(id));
            return result("Full tail.");
        };
        try { RecordingTranscriber.run(full, operation, oldDir, request, (n, total) -> {}); fail("Expected ambiguous failure"); }
        catch (IOException expected) { assertEquals("response lost", expected.getMessage()); }
        JSONObject combined = RecordingTranscriber.run(full, operation, oldDir, request, (n, total) -> {});
        assertEquals(3, calls.size());
        assertEquals("Paid prefix.\n\nRecovered middle.\n\nFull tail.", combined.getString("output"));
        RecordingTranscriber.run(full, operation, oldDir, (audio, id) -> { throw new AssertionError("Repeated paid request"); }, (n, total) -> {});
    }

    public void testSameDurationDifferentAacCannotReusePaidResultOrId() throws Exception {
        File cache = getInstrumentation().getTargetContext().getCacheDir();
        File source = syntheticAudio(cache, 3, 0);
        long trim = 1_000;
        File oldDir = AudioSegments.directory(source, AudioSegments.PART_MICROS, trim);
        assertTrue(oldDir.mkdir());
        File old = new File(oldDir, "part-0.m4a");
        // Change one AAC payload byte in the candidate, retaining its size, format and timestamps.
        byte[] bytes = Files.readAllBytes(source.toPath());
        MediaExtractor samples = new MediaExtractor();
        try {
            samples.setDataSource(source.getAbsolutePath()); samples.selectTrack(0); assertTrue(samples.advance());
            ByteBuffer packet = ByteBuffer.allocate(16 * 1024);
            int size = samples.readSampleData(packet, 0); assertTrue(size > 1); packet.position(0).limit(size);
            int offset = 0;
            while (offset <= bytes.length - size && !ByteBuffer.wrap(bytes, offset, size).equals(packet)) offset++;
            assertTrue("Fixture contains the selected AAC packet", offset <= bytes.length - size);
            bytes[offset + size / 2] ^= 1;
        } finally { samples.release(); }
        Files.write(old.toPath(), bytes);
        assertEquals(source.length(), old.length()); assertEquals(duration(source), duration(old));
        assertTrue(new File(oldDir, "part-0.m4a.ready").createNewFile());
        String operation = "changed-content-operation", oldId = operation + "-part-0";
        legacyState(old, operation, oldId, "Stale output.");

        List<String> calls = new ArrayList<>();
        AudioCapture.Recording restored = new AudioCapture.Recording(source, 0, trim);
        RecordingTranscriber.PartRequest request = (audio, id) -> {
            assertEquals(source, audio); assertFalse(oldId.equals(id)); calls.add(id);
            if (calls.size() == 1) throw new IOException("response lost");
            return result("New output.");
        };
        try { RecordingTranscriber.run(restored, operation, request, (n, total) -> {}); fail("Expected ambiguous failure"); }
        catch (IOException expected) { assertEquals("response lost", expected.getMessage()); }
        assertEquals("New output.", RecordingTranscriber.run(restored, operation, request, (n, total) -> {}).getString("output"));
        assertEquals(2, calls.size()); assertEquals(calls.get(0), calls.get(1));
    }
    static long duration(File file) throws Exception {
        MediaExtractor extractor=new MediaExtractor();
        try { extractor.setDataSource(file.getAbsolutePath()); return extractor.getTrackFormat(0).getLong(MediaFormat.KEY_DURATION); }
        finally { extractor.release(); }
    }

    // Generate encoded test audio offline, without playing sound or recording the microphone.
    static File syntheticAudio(File directory, int seconds, long minimumBytes) throws Exception {
        return syntheticAudio(directory, seconds, minimumBytes, -1);
    }
    static File syntheticAudio(File directory, int seconds, long minimumBytes, int quietAfterSeconds) throws Exception {
        // Long fixtures repeat one encoded second. For a quiet tail, encode the actual transition.
        int cycleFrames = 44100 * (quietAfterSeconds < 0 ? 1 : seconds);
        int soundFrames = quietAfterSeconds < 0 ? cycleFrames : quietAfterSeconds * 44100;
        MediaFormat format=MediaFormat.createAudioFormat("audio/mp4a-latm",44100,1);
        format.setInteger(MediaFormat.KEY_AAC_PROFILE,MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        format.setInteger(MediaFormat.KEY_BIT_RATE,96000);
        MediaCodec codec=MediaCodec.createEncoderByType("audio/mp4a-latm");
        List<byte[]> samples=new ArrayList<>(); List<Long> times=new ArrayList<>();
        MediaFormat encoded=null; int supplied=0; boolean inputDone=false,done=false; Random random=new Random(14);
        codec.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE); codec.start();
        try {
            while(!done) {
                if(!inputDone) {
                    int input=codec.dequeueInputBuffer(10_000);
                    if(input>=0) {
                        ByteBuffer buffer=codec.getInputBuffer(input); buffer.clear();
                        int frames=Math.min(buffer.remaining()/2,cycleFrames-supplied);
                        for(int i=0;i<frames;i++)buffer.putShort((short)(supplied+i < soundFrames ? random.nextInt(16000)-8000 : 0));
                        inputDone=supplied+frames>=cycleFrames;
                        codec.queueInputBuffer(input,0,frames*2,supplied*1_000_000L/44100,inputDone?MediaCodec.BUFFER_FLAG_END_OF_STREAM:0); supplied+=frames;
                    }
                }
                MediaCodec.BufferInfo info=new MediaCodec.BufferInfo(); int output=codec.dequeueOutputBuffer(info,10_000);
                if(output==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) encoded=codec.getOutputFormat();
                if(output>=0) {
                    if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0) {
                        ByteBuffer data=codec.getOutputBuffer(output); data.position(info.offset); data.limit(info.offset+info.size);
                        byte[] bytes=new byte[info.size]; data.get(bytes); samples.add(bytes); times.add(info.presentationTimeUs);
                    }
                    done=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0; codec.releaseOutputBuffer(output,false);
                }
            }
        } finally { codec.stop(); codec.release(); }
        assertNotNull(encoded); assertFalse(samples.isEmpty());
        File file=File.createTempFile("synthetic-long-",".m4a",directory);
        MediaMuxer muxer=new MediaMuxer(file.getAbsolutePath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        try {
            int track=muxer.addTrack(encoded); muxer.start();
            long cycle=times.get(times.size()-1)+1024*1_000_000L/44100, written=0, start=0;
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            while(start<seconds*1_000_000L||written<minimumBytes) {
                for(int i=0;i<samples.size();i++) {
                    byte[] bytes=samples.get(i); info.set(0,bytes.length,start+times.get(i),MediaCodec.BUFFER_FLAG_KEY_FRAME);
                    muxer.writeSampleData(track,ByteBuffer.wrap(bytes),info); written+=bytes.length;
                }
                start+=cycle;
                if (quietAfterSeconds >= 0) break;
            }
            muxer.stop();
        } finally { muxer.release(); }
        return file;
    }
}
