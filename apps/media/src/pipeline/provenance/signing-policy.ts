// Published manifests carry attribution that survives a download. A private
// conversation must never add the sender's account details to the file.
export function maySignMedia(media: {
  messageConversationId: string | null;
  messageLifecycleProtected: boolean;
  messageViewOnce: boolean;
}) {
  return (
    !media.messageConversationId &&
    !media.messageLifecycleProtected &&
    !media.messageViewOnce
  );
}
