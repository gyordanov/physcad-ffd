// Messages to the panel. Whether it is open is asked each time instead of remembered, so no missed event or reload can make it wrong.

/** @param post delivers a message; `false` means the panel is not open, a throw that it cannot be reached */
export function createPanelLink(post) {
  const send = async (msg) => (await post(msg)) !== false;
  return { send, isOpen: () => send({ type: "ping" }).catch(() => false) };
}
