package app.typebridge;

import android.content.SharedPreferences;
import java.util.List;

/** Verified prefix and outstanding request for one editable draft. Stored before a send can reach the network. */
final class DraftHandoff {
    final String id, target, scope;
    final List<String> parts;
    final boolean legacyMultipart;
    final int partLimit;
    int index, generation;
    boolean attempted, queuedWithoutAmbiguity;

    DraftHandoff(String id, String target, String scope, String text, int partLimit, boolean legacyMultipart) {
        this.id=id;
        this.target=target;
        this.scope=scope;
        this.partLimit=partLimit;
        this.parts=BridgeClient.pasteParts(text,partLimit);
        this.legacyMultipart=legacyMultipart;
    }

    static DraftHandoff restore(SharedPreferences draft, String id, String text) {
        if (id.isEmpty()) return null;
        if (!id.equals(draft.getString("handoffId",""))) {
            // Earlier builds could submit several parts before saving a single parent ID.
            DraftHandoff legacy = new DraftHandoff(id,"","",text,0,text.length()>BridgeClient.OLD_PASTE_PART_LIMIT);
            legacy.attempted=true;
            return legacy;
        }
        int limit=draft.getInt("handoffPartLimit",draft.getBoolean("handoffMultipart",false) ? BridgeClient.OLD_PASTE_PART_LIMIT : 0);
        DraftHandoff saved = new DraftHandoff(id,draft.getString("handoffTarget",""),draft.getString("handoffScope",""),
                text,limit,draft.getBoolean("handoffLegacyMultipart",false));
        saved.index=draft.getInt("handoffIndex",0);
        saved.generation=draft.getInt("handoffGeneration",0);
        saved.attempted=draft.getBoolean("handoffAttempted",true);
        saved.queuedWithoutAmbiguity=draft.getBoolean("handoffKnownQueue",false);
        if (saved.index<0 || saved.index>=saved.parts.size() || saved.generation<0) {
            DraftHandoff invalid=new DraftHandoff(id,"","",text,0,true);
            invalid.attempted=true;
            return invalid;
        }
        return saved;
    }

    void save(SharedPreferences.Editor edit) {
        edit.putString("handoffId",id).putString("handoffTarget",target).putString("handoffScope",scope)
                .putBoolean("handoffMultipart",multipart()).putBoolean("handoffLegacyMultipart",legacyMultipart)
                .putInt("handoffPartLimit",partLimit).putInt("handoffIndex",index).putInt("handoffGeneration",generation)
                .putBoolean("handoffAttempted",attempted).putBoolean("handoffKnownQueue",queuedWithoutAmbiguity);
    }

    boolean multipart() { return parts.size()>1; }
    String partId() {
        String base=multipart() ? id+"-part-"+(index+1) : id;
        return generation==0 ? base : base+"-retry-"+generation;
    }
    boolean hasSuffix() { return index+1<parts.size(); }
    void confirmPart() { index++; generation=0; attempted=false; queuedWithoutAmbiguity=false; }
    void retryRejectedSuffix() { generation++; attempted=false; queuedWithoutAmbiguity=false; }
}
