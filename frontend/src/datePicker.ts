/** Native date pickers are optional (and may be blocked in embedded browsers).
 * Keep the input's normal click/keyboard behavior when showPicker is unavailable.
 */
export function openNativeDatePicker(input: { showPicker?: () => void }): void {
  try {
    input.showPicker?.();
  } catch {
    // WebViews / cross-origin frames may reject the picker; never block editing.
  }
}
