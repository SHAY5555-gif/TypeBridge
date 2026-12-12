// Keep receiver display values separate from user input. Only edits to the
// selected provider belong in a config write, even if status contains masks.
export function editDatabaseField(status, edits, field, value) {
  return { ...edits, editStart: edits.editStart ?? status, [field]: value };
}

export function remainingDatabaseEdits(current, submitted) {
  const remaining = Object.entries(current).filter(([field, value]) => field !== 'editStart' && value !== submitted[field]);
  return remaining.length ? { editStart: current.editStart, ...Object.fromEntries(remaining) } : {};
}

export function databaseForm(status = {}, edits = {}) {
  status = edits.editStart ?? status;
  return {
    mode: status.mode || 'convex', convexUrl: status.convexUrl || '',
    supabaseUrl: status.supabaseUrl || '', supabaseTable: status.supabaseTable || 'transcripts',
    webhookUrl: status.webhookUrl || '', accessToken: '', supabaseKey: '', webhookSecret: '',
    ...edits,
  };
}

function databaseDestination(value) {
  const base = (value || '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  if (!/^https?:\/\/[^/]/i.test(base) || /[\s\\?#]/.test(base)) return '';
  try {
    const url = new URL(base);
    return url.username || url.password ? '' : url.href.replace(/\/+$/, '');
  } catch { return ''; }
}

const newKeyMessage = 'לשינוי כתובת מסד הנתונים יש להזין מפתח חדש ליעד החדש.';
const destinationChangedMessage = 'יש לרענן את Studio ולבדוק את היעד לפני שמירת פרטי החיבור.';

export async function saveDatabaseForm(bridge, edits) {
  const { cloudStatus: latestStatus, preferences } = bridge.getSnapshot();
  const cloudStatus = edits.editStart ?? latestStatus;
  const form = databaseForm(cloudStatus, edits);
  const { mode } = form;
  const urlField = `${mode}Url`;
  const savedDestination = cloudStatus.configured && cloudStatus.mode === mode && !(urlField in edits);
  if (!bridge.isWebView && !form[urlField]?.trim() && !savedDestination) return false;
  const config = { mode };
  if (urlField in edits) config[urlField] = edits[urlField].trim();
  if (mode === 'supabase' && 'supabaseTable' in edits) config.supabaseTable = edits.supabaseTable.trim() || 'transcripts';
  const secretField = { convex: 'accessToken', supabase: 'supabaseKey', webhook: 'webhookSecret' }[mode];
  const secret = edits[secretField]?.trim();
  if ((mode === 'supabase' || mode === 'convex') && urlField in edits) {
    const destination = databaseDestination(config[urlField]);
    if (!destination) throw new Error('יש להזין כתובת HTTP או HTTPS תקינה למסד הנתונים.');
    const saved = databaseDestination(cloudStatus[urlField]);
    if (saved && saved !== destination && !secret) {
      throw new Error(newKeyMessage);
    }
  }
  if (secret) config[secretField] = secret;
  if (mode === 'webhook' && edits.removeWebhookSecret) config.webhookSecret = '';
  if (secretField in config) {
    const expected = edits.editStart?.destinationIds?.[mode];
    if (!expected) throw new Error(destinationChangedMessage);
    config.expectedDestination = expected;
  }
  if (bridge.isWebView) config.autoSync = preferences.cloudSyncEnabled;
  try {
    await bridge.invoke('saveCloudConfig', config);
  } catch (error) {
    if (error.message === 'DESTINATION_CHANGED') throw new Error(destinationChangedMessage, { cause: error });
    // A stale or masked status cannot establish whether the receiver can reuse its key.
    if (['NEW_CONVEX_CREDENTIAL_REQUIRED', 'NEW_SUPABASE_KEY_REQUIRED'].includes(error.message)) throw new Error(newKeyMessage);
    throw error;
  }
  return true;
}

export function noteEditor(note = {}) {
  return { id: note.id || '', title: note.title || '', content: note.content || '', pinned: Boolean(note.pinned) };
}

export async function deleteStudioNote(bridge, id, setEditor) {
  await bridge.invoke('deleteNote', { id });
  setEditor(current => current.id === id ? noteEditor() : current);
}
