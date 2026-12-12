// EAS reads the project link created by eas init, or the release environment.
export default ({ config }) => ({
  ...config,
  name: 'TypeBridge',
  slug: 'typebridge',
  version: '1.0',
  ios: { bundleIdentifier: 'com.typebridge.mobile' },
  extra: { ...config.extra, eas: { projectId: process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId } },
});
