import {href, navigate} from "./router";
import {openSavedExample, SAVED_EXAMPLE_ID} from "./savedExample";

export async function openPublicDemo() {
  const hash = location.hash;
  const [path = ""] = hash.split("?");
  const [, page, id] = path.split("/");
  if (!hash || path === "#/demo") {
    const item = await openSavedExample();
    navigate(href("/case/" + item.id, {v: item.version}), {replace: true});
  } else if (page === "case" && id === SAVED_EXAMPLE_ID) {
    await openSavedExample();
  }
}
