/** Local fixture mode for screenshots and UI work. Never on in production. */
export function isIgnitePreview(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_IGNITE_PREVIEW === "1"
  );
}
