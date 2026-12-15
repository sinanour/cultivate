const NON_TEXT_INPUTS = ['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'];

/** Command-Z on a Mac, Control-Z elsewhere. */
export function isUndoShortcut(event: KeyboardEvent): boolean {
    return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z';
}

/** Command-Shift-Z on a Mac, Control-Shift-Z elsewhere. */
export function isRedoShortcut(event: KeyboardEvent): boolean {
    return (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z';
}

/** Whether keys pressed in this element edit text, so that the browser handles its own undo there. */
export function isEditingText(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target instanceof HTMLInputElement) return !NON_TEXT_INPUTS.includes(target.type);
    return target instanceof HTMLTextAreaElement || target.isContentEditable;
}

/** CloudScape keeps closed modals in the page, hidden. */
export function isModalOpen(): boolean {
    return [...document.querySelectorAll('[aria-modal="true"]')].some((modal) => modal.getClientRects().length > 0);
}

/** How to show the undo or redo shortcut to the user. */
export function undoShortcutLabel(action: 'undo' | 'redo' = 'undo'): string {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    if (action === 'redo') return mac ? '⇧⌘Z' : 'Ctrl+Shift+Z';
    return mac ? '⌘Z' : 'Ctrl+Z';
}
