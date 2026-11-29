export function naturalAssistantSpeech(text: string) {
  return text.replace(/^Hey, I’m VAANI\./u, 'Hey, I’m Vaani.')
    .replace(/^Hi, I’m MAYA\./u, 'Hi, I’m Maya.')
    .replace(/^Order [\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12} received\./iu, 'I’ve placed your order.');
}
