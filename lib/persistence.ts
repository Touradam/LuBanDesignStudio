import { bindingKey, combineKey, constrainedKey, decode, extrusionKey, faceKey, finishKey, formKey, legacyKey, machiningKey, modificationKey, parameterKey, patternKey, phaseTwoKey, revolveKey, storageKey } from "./model";

type Store = Pick<Storage, "getItem" | "setItem">;

// A session can replace only the exact slot it read or successfully wrote.
// Never overwrite earlier slots; preserve rejected current bytes before autosave.
export class ProjectSlot {
  private expected: string | null = null;
  private ready = false;
  private rejected = false;
  raw: string | null = null;
  legacy = false;

  read(store: Store) {
    this.expected = store.getItem(storageKey);
    this.raw = this.expected ?? store.getItem(formKey) ?? store.getItem(machiningKey) ?? store.getItem(patternKey) ?? store.getItem(revolveKey) ?? store.getItem(bindingKey) ?? store.getItem(parameterKey) ?? store.getItem(finishKey)
      ?? store.getItem(combineKey) ?? store.getItem(modificationKey) ?? store.getItem(faceKey)
      ?? store.getItem(extrusionKey) ?? store.getItem(constrainedKey)
      ?? store.getItem(phaseTwoKey) ?? store.getItem(legacyKey);
    this.legacy = this.expected === null && this.raw !== null;
    this.ready = true;
    this.rejected = this.raw !== null;
    return this.raw === null ? undefined : decode(this.raw);
  }
  accept() { this.rejected = false; }
  write(store: Store, text: string) {
    if (!this.ready || store.getItem(storageKey) !== this.expected)
      throw Error("The local project changed or could not be read. Download your copy before reloading.");
    if (this.rejected && this.expected !== null) {
      store.setItem(`luban:recovery:${crypto.randomUUID()}`, this.expected);
      this.accept();
    }
    store.setItem(storageKey, text);
    this.expected = text;
  }
}
