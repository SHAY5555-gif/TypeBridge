package app.typebridge;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

/** Copies compressed AAC frames without interrupting capture or re-encoding audio. */
final class AudioSegments {
    static final long PART_MICROS = 90_000_000;
    static final long OVERLAP_MICROS = 2_000_000;

    static final class NoRecordedAudio extends IOException {
        NoRecordedAudio() { super("No recorded audio"); }
    }

    static List<File> split(File source) throws IOException { return split(new AudioCapture.Recording(source, 0, 0), PART_MICROS); }

    static File directory(File source, long partMicros, long trim) {
        return new File(source.getParentFile(), source.getName() + ".segments-" + partMicros + "-" + trim);
    }

    static List<File> split(AudioCapture.Recording recording, long partMicros) throws IOException {
        File source = recording.file();
        if (partMicros <= OVERLAP_MICROS) throw new IllegalArgumentException("Invalid audio segment size");
        if (source.isFile() && source.length() == 0) throw new NoRecordedAudio();
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(source.getAbsolutePath());
            int track = -1;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                if (extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME).startsWith("audio/")) { track = i; break; }
            }
            if (track < 0) throw new NoRecordedAudio();
            MediaFormat format = extractor.getTrackFormat(track);
            long encodedDuration = format.getLong(MediaFormat.KEY_DURATION);
            extractor.selectTrack(track);
            if (encodedDuration <= 0 || extractor.getSampleTime() < 0) throw new NoRecordedAudio();
            // In the worst case all missing capture time came from the quiet tail.
            // Without capture timing (old drafts), no wall-clock trim is safe.
            long trim = recording.trimMicros(), captured = recording.capturedMicros();
            long appliedTrim = trim > 0 && trim < captured && trim < encodedDuration
                    ? Math.max(0, trim - Math.max(0, captured - encodedDuration)) : 0;
            long duration = encodedDuration - appliedTrim;
            if (appliedTrim == 0 && duration <= partMicros && source.length() <= 6 * 1024 * 1024) return java.util.Collections.singletonList(source);
            File directory = directory(source, partMicros, appliedTrim);
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Cannot prepare audio segments");
            List<File> files = new ArrayList<>();
            ByteBuffer buffer = ByteBuffer.allocate(256 * 1024);
            for (long start = 0; start < duration; start += partMicros - OVERLAP_MICROS) {
                DictationTask.checkpoint();
                long end = Math.min(duration, start + partMicros);
                File file = new File(directory, "part-" + files.size() + ".m4a");
                // A retry can reuse a completed part. Only the .ready file is considered complete.
                File ready = new File(directory, file.getName() + ".ready");
                if (!ready.isFile() || !file.isFile() || file.length() == 0) {
                    extractor.seekTo(start, MediaExtractor.SEEK_TO_CLOSEST_SYNC);
                    MediaMuxer muxer = new MediaMuxer(file.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
                    try {
                        int outputTrack = muxer.addTrack(format); muxer.start();
                        long firstSample = extractor.getSampleTime();
                        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
                        while (extractor.getSampleTime() >= 0 && extractor.getSampleTime() < end) {
                            DictationTask.checkpoint();
                            buffer.clear(); int size = extractor.readSampleData(buffer, 0);
                            if (size < 0) break;
                            info.set(0, size, extractor.getSampleTime() - firstSample, MediaCodec.BUFFER_FLAG_KEY_FRAME);
                            muxer.writeSampleData(outputTrack, buffer, info); extractor.advance();
                        }
                        muxer.stop();
                    } finally { muxer.release(); }
                    if (file.length() <= 0 || file.length() > 32 * 1024 * 1024) throw new IOException("Cannot prepare audio segment");
                    if (!ready.exists() && !ready.createNewFile()) throw new IOException("Cannot finalize audio segment");
                }
                files.add(file);
                if (end == duration) break;
            }
            return files;
        } catch (RuntimeException error) { throw new IOException("Cannot read the saved recording", error); }
        finally { extractor.release(); }
    }

    // Remuxing can change MP4 container metadata. Compare the complete AAC track,
    // then use the old container itself so an ambiguous request has identical bytes.
    static boolean sameAac(File previous, File current) {
        MediaExtractor a = new MediaExtractor(), b = new MediaExtractor();
        try {
            a.setDataSource(previous.getAbsolutePath()); b.setDataSource(current.getAbsolutePath());
            if (a.getTrackCount() != 1 || b.getTrackCount() != 1) return false;
            MediaFormat x = a.getTrackFormat(0), y = b.getTrackFormat(0);
            if (!"audio/mp4a-latm".equals(x.getString(MediaFormat.KEY_MIME)) || !"audio/mp4a-latm".equals(y.getString(MediaFormat.KEY_MIME))
                    || x.getInteger(MediaFormat.KEY_SAMPLE_RATE) != y.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                    || x.getInteger(MediaFormat.KEY_CHANNEL_COUNT) != y.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    || x.getLong(MediaFormat.KEY_DURATION) != y.getLong(MediaFormat.KEY_DURATION)
                    || x.getByteBuffer("csd-0") == null || !x.getByteBuffer("csd-0").equals(y.getByteBuffer("csd-0"))) return false;
            for (String key : new String[]{MediaFormat.KEY_ENCODER_DELAY, MediaFormat.KEY_ENCODER_PADDING}) {
                if (x.containsKey(key) != y.containsKey(key) || (x.containsKey(key) && x.getInteger(key) != y.getInteger(key))) return false;
            }
            a.selectTrack(0); b.selectTrack(0);
            if (a.getSampleTime() < 0) return false;
            ByteBuffer left = ByteBuffer.allocate(256 * 1024), right = ByteBuffer.allocate(256 * 1024);
            while (a.getSampleTime() >= 0) {
                if (a.getSampleTime() != b.getSampleTime() || a.getSampleFlags() != b.getSampleFlags()) return false;
                left.clear(); right.clear();
                int size = a.readSampleData(left, 0);
                if (size <= 0 || size != b.readSampleData(right, 0)) return false;
                left.position(0).limit(size); right.position(0).limit(size);
                if (!left.equals(right)) return false;
                a.advance(); b.advance();
            }
            return b.getSampleTime() < 0;
        } catch (IOException | RuntimeException unreadable) { return false; }
        finally { a.release(); b.release(); }
    }
}
