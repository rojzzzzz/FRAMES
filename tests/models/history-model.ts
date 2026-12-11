/** Independent scalar specification of ADR 0001. No product imports or history effects. */
type Field = 'text' | 'x';
type Item = { incarnation: number; revision: number; text: string; x: number; clocks: Record<Field, number> };
type Edit = { id: string; field: Field; before: string | number; beforeClock: number; incarnation: number }
  | { id: string; field: 'object'; before: Item | undefined; beforeClock: number };
type Event = { actor: string; task: string | undefined; revision: number; edits: Edit[]; reverts?: number; conflictOnly?: true };

export class HistoryModel {
  revision = 0;
  objects = new Map<string, Item>();
  tombstones = new Map<string, number>();
  private events: Event[] = [];

  create(actor: string, id: string, task?: string) {
    if (this.objects.has(id) || this.tombstones.has(id)) throw new Error('Used identity');
    const revision = ++this.revision;
    this.objects.set(id, { incarnation: revision, revision, text: 'Original', x: 0, clocks: { text: revision, x: revision } });
    this.events.push({ actor, task, revision, edits: [{ id, field: 'object', before: undefined, beforeClock: 0 }] });
  }

  remove(actor: string, id: string, task?: string) {
    const item = this.objects.get(id);
    if (!item) throw new Error('Missing object');
    const revision = ++this.revision;
    this.events.push({ actor, task, revision, edits: [{ id, field: 'object', before: structuredClone(item), beforeClock: item.revision }] });
    this.objects.delete(id); this.tombstones.set(id, revision);
  }

  conflict(actor: string, task: string) {
    this.events.push({ actor, task, revision: ++this.revision, edits: [], conflictOnly: true });
  }

  /** Existing product revision undo: later changes must be cancelled, with the same actor. */
  revert(actor: string, target: number): boolean {
    const original = this.events[target - 1];
    if (!original || original.actor !== actor) return false;
    const later = this.events.slice(target).filter(event => !event.conflictOnly);
    if (later.some(event => event.actor !== actor)) return false;
    // Reduce from the newest end: an inverse cancels its target, while any
    // remaining effective event is a dependency that prevents this reversal.
    const cancelled = new Set<number>();
    for (const event of later.reverse()) {
      if (cancelled.has(event.revision)) continue;
      if (event.reverts === undefined || event.reverts <= target) return false;
      cancelled.add(event.reverts);
    }
    const revision = ++this.revision;
    const edits = [...original.edits].reverse().map(edit => this.compensate(edit, revision));
    this.events.push({ actor, task: undefined, revision, edits, reverts: target });
    return true;
  }

  private compensate(edit: Edit, revision: number): Edit {
    const item = this.objects.get(edit.id);
    if (edit.field === 'object') {
      const inverse: Edit = { id: edit.id, field: 'object', before: structuredClone(item), beforeClock: item?.revision ?? this.tombstones.get(edit.id) ?? 0 };
      if (edit.before) {
        this.objects.set(edit.id, { ...structuredClone(edit.before), revision, clocks: { text: revision, x: revision } });
        this.tombstones.delete(edit.id);
      } else {
        this.objects.delete(edit.id); this.tombstones.set(edit.id, revision);
      }
      return inverse;
    }
    if (!item) throw new Error('Missing object');
    const inverse: Edit = { ...edit, before: item[edit.field], beforeClock: item.clocks[edit.field] };
    Object.assign(item, { [edit.field]: edit.before, revision }); item.clocks[edit.field] = revision;
    return inverse;
  }

  write(actor: string, id: string, field: Field, value: string | number, task?: string) {
    const item = this.objects.get(id);
    if (!item) throw new Error('Missing object');
    const revision = ++this.revision;
    this.events.push({ actor, task, revision, edits: [{ id, field, before: item[field], beforeClock: item.clocks[field], incarnation: item.incarnation }] });
    Object.assign(item, { [field]: value, revision });
    item.clocks[field] = revision;
  }

  undoTask(task: string): string[] {
    const conflicts: string[] = [], revision = ++this.revision;
    // Logical ownership can walk back through several writes by this task;
    // physical clocks always advance to the compensation revision.
    const ownership = new Map<string, number>();
    const edits: Edit[] = [];
    for (const event of [...this.events].reverse().filter(event => event.task === task)) {
      for (const edit of event.edits) {
        const key = edit.field === 'object' ? edit.id : `${edit.id}:${edit.field}`, item = this.objects.get(edit.id);
        const clock = edit.field === 'object' ? item?.revision ?? this.tombstones.get(edit.id) : item?.clocks[edit.field];
        if ((edit.field !== 'object' && item?.incarnation !== edit.incarnation) || (ownership.get(key) ?? clock) !== event.revision) {
          conflicts.push(key); continue;
        }
        edits.push(this.compensate(edit, revision));
        ownership.set(key, edit.beforeClock);
        if (edit.field === 'object' && edit.before) {
          ownership.set(`${edit.id}:text`, edit.before.clocks.text);
          ownership.set(`${edit.id}:x`, edit.before.clocks.x);
        }
        const restored = this.objects.get(edit.id);
        if (restored) ownership.set(edit.id, Math.max(restored.incarnation,
          ownership.get(`${edit.id}:text`) ?? restored.clocks.text, ownership.get(`${edit.id}:x`) ?? restored.clocks.x));
      }
    }
    this.events.push({ actor: 'human', task: undefined, revision, edits });
    return [...new Set(conflicts)];
  }
}
