/**
 * What the streamer has to accept before downloading. Raise TERMS_VERSION
 * whenever the wording changes or a new risk is added, so everyone is asked again.
 */
export const TERMS_VERSION = 3;

export const TERMS = {
  title: "Before you download",
  points: [
    "The downloader saves copies of your own videos from YouTube. YouTube's terms do not allow downloading except through YouTube's own features, so using it could put your account at risk, including suspension.",
    "You are responsible for having the rights to everything you download and stream, including any music in it.",
    "By accepting, you use it at your own risk, and you take on responsibility and liability for anything that happens to your accounts or content as a result. OneEncode comes with no warranty, and as far as the law allows its author and contributors are not liable for any loss arising from your use of it.",
  ],
  agreement: "I have read this, I understand my account could be affected, and I accept that risk and responsibility.",
};
