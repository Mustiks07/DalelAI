export function WorkspaceIcon({ name, size = 20 }: { name: string; size?: number }) {
  return <svg aria-hidden="true" focusable="false" width={size} height={size} className={name === "mark" ? "ws-mark" : "ws-icon"}>
    <use href={`${import.meta.env.BASE_URL}interface-icons.svg#i-${name}`} />
  </svg>;
}
