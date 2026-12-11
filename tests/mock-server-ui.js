/**
 * A stand-in for `@minecraft/server-ui` that answers forms from a script.
 *
 * A test queues the answers it wants and each `show()` takes the next one.
 * That makes the menu layer testable at all: which screens a given role can
 * reach, which buttons they are offered, and what a flow does with the answer.
 *
 * An empty queue means "the player closed it", which is also how a test asserts
 * that a screen was never reached: the flow simply cancels.
 *
 * ── Answer shapes ──────────────────────────────────────────────────────────
 *
 * Action form: a button index, or text the button's label contains.
 *
 * Data-driven form (`CustomForm`):
 *
 *   - a plain object — fill the inputs in the order they were added, one value
 *     per key in the object's order, then press the first visible button. That
 *     is how an input form built by `forms.modal()` is saved, since its submit
 *     button is the only button it adds.
 *   - an array — steps taken in order while the form stays open: an object
 *     fills inputs as above without pressing anything, a number or string
 *     presses a visible button. If the steps end with the form still open, the
 *     player closes it.
 *
 * Writing to an input that is hidden at the time throws: a player cannot reach
 * a control that is not drawn, so a test that needs to is testing the wrong
 * thing.
 */

export const FormCancelationReason = {
  UserBusy: 'UserBusy',
  UserClosed: 'UserClosed',
};

export const DataDrivenScreenClosedReason = {
  ClientClosed: 'ClientClosed',
  ServerClosed: 'ServerClosed',
  UserBusy: 'UserBusy',
};

export const TextFilteringError = {
  DisabledByPlayer: 'DisabledByPlayer',
  TextProcessorServiceUnreachable: 'TextProcessorServiceUnreachable',
  Unknown: 'Unknown',
};

/** Queued answers, oldest first. */
const answers = [];

/** Every form shown since the last reset, for assertions. */
const shown = [];

/**
 * What the text filter does with a string. Identity by default; a test can
 * install one that masks a word to exercise the refusal path, or one that
 * returns a list of reasons to exercise the fail-open path.
 *
 * @type {(text: string) => string | string[]}
 */
let filter = (text) => text;

/** @param {(text: string) => string | string[]} fn */
export function __setFilter(fn) {
  filter = fn;
}

/**
 * Queues one answer.
 *
 * @param {unknown} answer
 */
export function __answer(answer) {
  answers.push(answer);
}

/** Queues several answers in order. */
export function __answers(...list) {
  for (const answer of list) answers.push(answer);
}

/** Everything shown, in order: `{ kind, title, body, buttons, inputs }`. */
export function __shown() {
  return shown.map((entry) => ({ ...entry }));
}

/** The most recently shown form. */
export function __lastShown() {
  return shown.length === 0 ? undefined : { ...shown[shown.length - 1] };
}

export function __resetForms() {
  answers.length = 0;
  shown.length = 0;
  filter = (text) => text;
}

/** Strips formatting codes so assertions read as plain text. */
function plain(text) {
  return String(text).replace(/§./g, '');
}

// ── Observables ───────────────────────────────────────────────────────────

class Observable {
  constructor(data, options) {
    this._data = data;
    this._listeners = [];
    this.clientWritable = options?.clientWritable === true;
  }
  getData() {
    return this._data;
  }
  setData(data) {
    if (data === this._data) return;
    this._data = data;
    for (const listener of [...this._listeners]) listener(data);
  }
  subscribe(callback) {
    this._listeners.push(callback);
    return callback;
  }
  unsubscribe(callback) {
    const index = this._listeners.indexOf(callback);
    if (index < 0) return false;
    this._listeners.splice(index, 1);
    return true;
  }
}

export class ObservableBoolean extends Observable {}
export class ObservableNumber extends Observable {}
export class ObservableString extends Observable {
  async getFilteredText() {
    return filter(this._data);
  }
}

/** A plain value or an observable's current value. */
function current(value) {
  return value instanceof Observable ? value.getData() : value;
}

/** Whether an element with this `visible` option is drawn right now. */
function isVisible(visible) {
  return visible === undefined ? true : Boolean(current(visible));
}

// ── Action form ───────────────────────────────────────────────────────────

export class ActionFormData {
  constructor() {
    this._title = '';
    this._body = '';
    this._buttons = [];
  }
  title(text) {
    this._title = String(text);
    return this;
  }
  body(text) {
    this._body = String(text);
    return this;
  }
  button(text) {
    this._buttons.push(String(text));
    return this;
  }
  header(text) {
    this._body += `\n${String(text)}`;
    return this;
  }
  label(text) {
    this._body += `\n${String(text)}`;
    return this;
  }
  divider() {
    return this;
  }

  async show() {
    const entry = {
      kind: 'action',
      title: plain(this._title),
      body: plain(this._body),
      buttons: this._buttons.map(plain),
    };
    shown.push(entry);

    if (answers.length === 0) {
      return { canceled: true, cancelationReason: FormCancelationReason.UserClosed };
    }

    const answer = answers.shift();
    // A label is friendlier than an index in a test, and survives a button
    // being inserted above it.
    const index =
      typeof answer === 'string'
        ? entry.buttons.findIndex((b) => b.includes(answer))
        : Number(answer);

    if (index < 0 || index >= entry.buttons.length) {
      throw new Error(
        `no button matching ${JSON.stringify(answer)} on "${entry.title}"; ` +
          `had: ${entry.buttons.map((b) => b.split('\n')[0]).join(' | ')}`,
      );
    }
    return { canceled: false, selection: index };
  }
}

// ── Data-driven form ──────────────────────────────────────────────────────

export class CustomForm {
  constructor(player, title) {
    this._player = player;
    this._title = title;
    /** Text, inputs and buttons in the order they were added. */
    this._elements = [];
    this._showing = false;
    this._closedByServer = false;
  }

  header(text, options) {
    this._elements.push({ kind: 'text', text, visible: options?.visible });
    return this;
  }
  label(text, options) {
    this._elements.push({ kind: 'text', text, visible: options?.visible });
    return this;
  }
  divider() {
    return this;
  }
  spacer() {
    return this;
  }
  image() {
    return this;
  }
  toggle(label, value, options) {
    this._elements.push({ kind: 'input', type: 'toggle', label, value, visible: options?.visible });
    return this;
  }
  slider(label, value, min, max, options) {
    this._elements.push({ kind: 'input', type: 'slider', label, value, visible: options?.visible });
    return this;
  }
  dropdown(label, value, items, options) {
    this._elements.push({
      kind: 'input',
      type: 'dropdown',
      label,
      value,
      items: items.map((item) => plain(item.label)),
      visible: options?.visible,
    });
    return this;
  }
  textField(label, value, options) {
    this._elements.push({ kind: 'input', type: 'textField', label, value, visible: options?.visible });
    return this;
  }
  button(label, onClick, options) {
    this._elements.push({ kind: 'button', label, onClick, visible: options?.visible });
    return this;
  }
  multiButtonRow(buttons, options) {
    for (const button of buttons) {
      this._elements.push({
        kind: 'button',
        label: button.label,
        onClick: button.onClick,
        visible: button.options?.visible,
        rowVisible: options?.visible,
      });
    }
    return this;
  }
  closeButton() {
    return this;
  }
  isShowing() {
    return this._showing;
  }
  close() {
    if (!this._showing) throw new Error('FormVisibilityError: the form is not showing');
    this._showing = false;
    this._closedByServer = true;
  }

  _visibleButtons() {
    return this._elements.filter(
      (e) => e.kind === 'button' && isVisible(e.visible) && isVisible(e.rowVisible),
    );
  }

  _snapshot(entry) {
    entry.title = plain(current(this._title));
    entry.body = this._elements
      .filter((e) => e.kind === 'text' && isVisible(e.visible))
      .map((e) => plain(current(e.text)))
      .filter((text) => text !== '')
      .join('\n');
    entry.buttons = this._visibleButtons().map((e) => plain(current(e.label)));
    entry.inputs = this._elements
      .filter((e) => e.kind === 'input' && isVisible(e.visible))
      .map((e) => ({ kind: e.type, label: plain(current(e.label)), items: e.items }));
  }

  _fill(values) {
    const inputs = this._elements.filter((e) => e.kind === 'input');
    Object.keys(values).forEach((key, index) => {
      const input = inputs[index];
      if (!input) throw new Error(`"${plain(current(this._title))}" has no input #${index} for ${key}`);
      if (!input.value.clientWritable) {
        throw new Error(`input "${plain(current(input.label))}" is not client-writable`);
      }
      const value = values[key];
      if (!isVisible(input.visible) && value !== input.value.getData()) {
        throw new Error(`input "${plain(current(input.label))}" is hidden and cannot be set`);
      }
      input.value.setData(value);
    });
  }

  _press(answer, entry) {
    const buttons = this._visibleButtons();
    const labels = buttons.map((e) => plain(current(e.label)));
    const index =
      typeof answer === 'string' ? labels.findIndex((b) => b.includes(answer)) : Number(answer);
    if (index < 0 || index >= buttons.length) {
      throw new Error(
        `no button matching ${JSON.stringify(answer)} on "${entry.title}"; ` +
          `had: ${labels.map((b) => b.split('\n')[0]).join(' | ')}`,
      );
    }
    buttons[index].onClick();
  }

  async show() {
    this._showing = true;
    this._closedByServer = false;
    const entry = { kind: 'custom' };
    this._snapshot(entry);
    shown.push(entry);

    if (answers.length > 0) {
      const answer = answers.shift();
      const steps = Array.isArray(answer)
        ? answer
        : typeof answer === 'object' && answer !== null
          ? [answer, 0]
          : [answer];

      for (const step of steps) {
        if (!this._showing) break;
        if (typeof step === 'object' && step !== null) this._fill(step);
        else this._press(step, entry);
        this._snapshot(entry);
      }
    }

    const byServer = this._closedByServer;
    this._showing = false;
    return byServer
      ? DataDrivenScreenClosedReason.ServerClosed
      : DataDrivenScreenClosedReason.ClientClosed;
  }
}
