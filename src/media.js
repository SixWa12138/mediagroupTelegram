export function extractMedia(message) {
  const id = message?.message_id;
  // Telegram also exposes animations as documents for older clients.
  if (!Number.isSafeInteger(id) || id <= 0 || message.animation) return null;

  if (Array.isArray(message.photo)) {
    let largest = null;
    for (const size of message.photo) {
      if (!size?.file_id) continue;
      if (!largest || size.width * size.height >= largest.width * largest.height) {
        largest = size;
      }
    }
    return largest ? { id, type: "photo", media: largest.file_id } : null;
  }

  if (message.video?.file_id) {
    const { file_id, width, height, duration } = message.video;
    return { id, type: "video", media: file_id, width, height, duration };
  }

  // copyMessage only needs the source message ID.
  if (message.audio) return { id, type: "audio" };
  if (message.document) return { id, type: "document" };
  return null;
}

export function buildRequests(chatId, items) {
  const album = [];
  const copies = [];
  for (const { id, ...item } of [...items].sort((a, b) => a.id - b.id)) {
    if (item.type === "photo" || item.type === "video") {
      if (item.type === "video") item.supports_streaming = true;
      album.push(item);
    } else {
      copies.push({
        method: "copyMessage",
        body: { chat_id: chatId, from_chat_id: chatId, message_id: id },
      });
    }
  }

  const requests = [];
  if (album.length === 1) {
    const { type, media, ...metadata } = album[0];
    requests.push({
      method: type === "photo" ? "sendPhoto" : "sendVideo",
      body: { chat_id: chatId, [type]: media, ...metadata },
    });
  } else {
    // sendMediaGroup accepts 2–10 items. Split the final 11 as 9 + 2.
    while (album.length) {
      const media = album.splice(0, album.length === 11 ? 9 : 10);
      requests.push({ method: "sendMediaGroup", body: { chat_id: chatId, media } });
    }
  }
  return requests.concat(copies);
}
