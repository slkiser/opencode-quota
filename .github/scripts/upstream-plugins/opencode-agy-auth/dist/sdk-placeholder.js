// src/acp/sdk-placeholder.ts
var MESSAGE = "google-agy-acp models are provided by the opencode-agy-auth plugin. Make sure the plugin is enabled and runs on OpenCode v2.4.0 or newer.";
function createGoogleAgyAcp() {
  return {
    languageModel() {
      throw new Error(MESSAGE);
    }
  };
}
var sdk_placeholder_default = createGoogleAgyAcp;
export {
  createGoogleAgyAcp,
  sdk_placeholder_default as default
};
//# sourceMappingURL=sdk-placeholder.js.map