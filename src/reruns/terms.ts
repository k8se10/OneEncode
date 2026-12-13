/**
 * What the streamer has to accept before the rerun channel will run. Raise
 * TERMS_VERSION whenever the wording changes or a feature adds a new risk, so
 * everyone is asked again.
 */
export const TERMS_VERSION = 2;

export const TERMS = {
  title: "Before you use the rerun channel",
  points: [
    "The channel plays YouTube videos inside OneEncode's own player and draws over them: your logo, the information bar, notices and title cards. Each video also starts muted behind a title card. YouTube's terms for embedded players do not allow this.",
    "The downloader saves copies of your own videos from YouTube. YouTube's terms do not allow downloading except through YouTube's own features.",
    "Using these features could put your accounts at risk. YouTube, or a platform you stream to, could remove content, limit or remove monetisation, or suspend or close your account. Platforms also have their own rules about repeated or pre-recorded streams.",
    "You are responsible for having the rights to everything you play, including any music in it.",
    "By accepting, you use these features at your own risk, and you take on responsibility and liability for anything that happens to your accounts or content as a result. OneEncode comes with no warranty, and as far as the law allows its author and contributors are not liable for any loss arising from your use of it.",
  ],
  agreement: "I have read this, I understand my accounts could be affected, and I accept that risk and responsibility.",
};
