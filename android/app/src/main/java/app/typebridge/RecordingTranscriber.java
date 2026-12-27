package app.typebridge;

import android.util.AtomicFile;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Bounded uploads with durable part results; retries do not repeat completed ASR requests. */
final class RecordingTranscriber {
    interface PartRequest { JSONObject transcribe(File audio, String id) throws Exception; }

    static JSONObject run(AudioCapture.Recording recording, String id, PartRequest request, BiConsumer<Integer,Integer> progress) throws Exception {
        File legacyDir = recording.capturedMicros() <= 0 && recording.trimMicros() > 0
            ? AudioSegments.directory(recording.file(), AudioSegments.PART_MICROS, recording.trimMicros()) : null;
        return run(AudioSegments.split(recording, AudioSegments.PART_MICROS), id, legacyDir, request, progress);
    }

    static JSONObject run(List<File> parts, String id, PartRequest request, BiConsumer<Integer,Integer> progress) throws Exception {
        return run(parts, id, null, request, progress);
    }

    static JSONObject run(List<File> parts, String id, File legacyDir, PartRequest request, BiConsumer<Integer,Integer> progress) throws Exception {
        if (parts.isEmpty()) throw new AudioSegments.NoRecordedAudio();
        String retryId = legacyDir == null ? id : id + "-untrimmed";
        JSONObject combined = new JSONObject().put("requestId",retryId);
        JSONArray uncertainties=new JSONArray(), corrections=new JSONArray(), warnings=new JSONArray();
        String transcript="", output=""; boolean transformed=true, review=false;
        for(int index=0; index<parts.size(); index++) {
            DictationTask.checkpoint();
            progress.accept(index,parts.size());
            File audio=parts.get(index);
            AtomicFile cache=cacheFor(audio,retryId);
            JSONObject state=cache.getBaseFile().exists()?read(cache):null;
            if (legacyDir != null && (state == null || state.optJSONObject("result") == null)) {
                File previous = new File(legacyDir, "part-" + index + ".m4a");
                // The persisted operation ID binds mode, languages, context and providers.
                // A provider change starts a new operation. Never search other IDs here.
                if (previous.isFile() && new File(legacyDir, previous.getName() + ".ready").isFile()) {
                    AtomicFile priorCache = cacheFor(previous, id);
                    JSONObject prior = null;
                    try { prior = read(priorCache); }
                    catch (IOException | JSONException ignored) { /* No usable legacy checkpoint. */ }
                    if (prior != null && prior.opt("id") instanceof String && !prior.getString("id").isEmpty()
                            && (state == null || prior.optJSONObject("result") != null)
                            && AudioSegments.sameAac(previous, audio)) {
                        audio = previous; cache = priorCache; state = prior;
                    }
                }
            }
            if(state==null) state=new JSONObject().put("id",retryId+"-part-"+index);
            JSONObject result=state.optJSONObject("result");
            if(result==null) {
                DictationTask.checkpoint();
                save(cache,state);
                try { result=request.transcribe(audio,state.getString("id")); }
                catch(Exception error) {
                    DictationTask.checkpoint();
                    if(java.util.Arrays.asList("ALL_PROVIDERS_FAILED","PROCESSING_FAILED").contains(error.getMessage())) {
                        state.put("id",UUID.randomUUID().toString()); save(cache,state);
                    }
                    throw error;
                }
                DictationTask.checkpoint();
                state.put("result",result); save(cache,state);
            }
            transcript=join(transcript,result.optString("transcript"));
            output=join(output,result.optString("output"));
            transformed &= result.optBoolean("transformed"); review |= result.optBoolean("needsReview");
            append(uncertainties,result.optJSONArray("uncertainties")); append(corrections,result.optJSONArray("corrections")); append(warnings,result.optJSONArray("warnings"));
        }
        progress.accept(parts.size(),parts.size());
        return combined.put("transcript",transcript).put("output",output).put("transformed",transformed).put("needsReview",review)
            .put("uncertainties",uncertainties).put("corrections",corrections).put("warnings",warnings);
    }
    private static AtomicFile cacheFor(File audio, String id) {
        return new AtomicFile(new File(audio.getParentFile(), audio.getName() + "." + id + ".result.json"));
    }
    private static JSONObject read(AtomicFile cache) throws IOException, JSONException {
        return new JSONObject(new String(cache.readFully(), StandardCharsets.UTF_8));
    }
    private static void save(AtomicFile file, JSONObject value) throws Exception {
        FileOutputStream stream=file.startWrite();
        try { stream.write(value.toString().getBytes(StandardCharsets.UTF_8)); file.finishWrite(stream); }
        catch(Exception error) { file.failWrite(stream); throw error; }
    }
    private static void append(JSONArray to, JSONArray from) { if(from!=null)for(int i=0;i<from.length();i++)to.put(from.opt(i)); }

    static String join(String previous, String next) {
        if(previous.trim().isEmpty()) return next.trim();
        if(next.trim().isEmpty()) return previous;
        // Match only a short exact word overlap from the repeated two seconds of audio.
        Pattern words=Pattern.compile("[\\p{L}\\p{N}]+(?:['׳][\\p{L}\\p{N}]+)*");
        java.util.ArrayList<String> left=new java.util.ArrayList<>(), right=new java.util.ArrayList<>();
        java.util.ArrayList<Integer> ends=new java.util.ArrayList<>();
        Matcher a=words.matcher(previous), b=words.matcher(next);
        while(a.find()) left.add(a.group().toLowerCase(java.util.Locale.ROOT));
        while(b.find()) { right.add(b.group().toLowerCase(java.util.Locale.ROOT)); ends.add(b.end()); }
        for(int count=Math.min(12,Math.min(left.size(),right.size())); count>=2; count--) {
            if(left.subList(left.size()-count,left.size()).equals(right.subList(0,count))) {
                String remainder=next.substring(ends.get(count-1));
                if(remainder.trim().isEmpty()) return previous;
                if(previous.matches("(?s).*[.!?,;:…]$")) remainder=remainder.replaceFirst("^[.!?,;:…]+","");
                return previous.replaceFirst("\\s+$","")+remainder;
            }
        }
        return previous.replaceFirst("\\s+$","")+"\n\n"+next.replaceFirst("^\\s+","");
    }
}
