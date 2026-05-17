// Ambient declarations for File System Access permission methods.
//
// The TS DOM lib (lib.dom.d.ts) typings shipped with TypeScript 5.9 do not
// yet include `queryPermission` / `requestPermission` on FileSystemHandle.
// These are the WICG persistent-permissions extensions, available in Chrome
// 86+ at runtime. We augment the lib types here so application code can call
// the methods without `(handle as any)` casts.
//
// References:
// - WICG spec: https://wicg.github.io/file-system-access/#api-filesystemhandle-querypermission
// - MDN: https://developer.mozilla.org/en-US/docs/Web/API/FileSystemHandle/queryPermission
// - Chrome 122+ persistent-permissions reframing (CONTEXT.md D-04 + RESEARCH Reframing 1)
//
// This file lives under `src/types/` (already on the tsconfig include path),
// so the augmentation is picked up everywhere in the project.

interface FileSystemHandlePermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

interface FileSystemHandle {
  queryPermission(
    descriptor?: FileSystemHandlePermissionDescriptor,
  ): Promise<PermissionState>;
  requestPermission(
    descriptor?: FileSystemHandlePermissionDescriptor,
  ): Promise<PermissionState>;
}

// `window.showDirectoryPicker` (and the sibling `showOpenFilePicker` /
// `showSaveFilePicker`) are part of the same WICG File System Access spec
// and are missing from TS 5.9 lib.dom. Plan 02-08 calls
// `window.showDirectoryPicker` from the popup's gesture-bound click
// handlers; declare here so the call sites typecheck without `(window as
// any)` casts.
interface DirectoryPickerOptions {
  id?: string;
  mode?: 'read' | 'readwrite';
  startIn?:
    | FileSystemHandle
    | 'desktop'
    | 'documents'
    | 'downloads'
    | 'music'
    | 'pictures'
    | 'videos';
}

interface Window {
  showDirectoryPicker(
    options?: DirectoryPickerOptions,
  ): Promise<FileSystemDirectoryHandle>;
}
