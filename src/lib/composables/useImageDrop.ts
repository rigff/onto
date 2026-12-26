import { ref } from "vue";

/** Картинки, перетащенные в окно из проводника или другого окна. */
export function useImageDrop(addFiles: (files: File[]) => Promise<void>) {
  const dragging = ref(false);

  function isImageFile(item: DataTransferItem): boolean {
    return item.kind === "file" && (item.type === "" || item.type.startsWith("image/"));
  }

  function carriesImages(dataTransfer: DataTransfer | null): boolean {
    if (!dataTransfer) return false;
    const items = Array.from(dataTransfer.items ?? []);
    if (items.length > 0) return items.some(isImageFile);
    return Array.from(dataTransfer.types ?? []).includes("Files");
  }

  function onDragOver(event: DragEvent): void {
    if (!carriesImages(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    dragging.value = true;
  }

  function onDragLeave(event: DragEvent): void {
    const current = event.currentTarget;
    if (current instanceof Node && event.relatedTarget instanceof Node && current.contains(event.relatedTarget)) return;
    dragging.value = false;
  }

  function onDrop(event: DragEvent): void {
    dragging.value = false;
    if (!carriesImages(event.dataTransfer)) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith("image/"));
    if (files.length > 0) void addFiles(files);
  }

  return { dragging, onDragOver, onDragLeave, onDrop };
}
