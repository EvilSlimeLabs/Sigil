// @ts-check
/**
 * The form layer: every screen the pack shows is built here.
 *
 * Two families of form are in use, each where it fits:
 *
 *   - `ActionFormData` for button menus and yes/no confirmations — a list of
 *     choices that closes on the first press. {@link action} wraps it.
 *   - `CustomForm` (the data-driven forms) for everything that takes input or
 *     changes while it is open: the input screens built by {@link modal}, the
 *     list picker in {@link pick}, and read-only live screens from
 *     {@link showLive}.
 *
 * ── How a data-driven form reports back ────────────────────────────────────
 *
 * A `CustomForm` has no response object. Each control is bound to an
 * observable that the client writes into as the player edits it, and a button
 * runs a callback while the form is still open. `show()` resolves only when the
 * form closes, with the reason it closed. So a screen here records its answers
 * in observables, decides in a button callback what the press meant, closes the
 * form itself, and reads the outcome once `show()` resolves.
 *
 * Every input observable is created `clientWritable`; without that the client
 * cannot write the player's edits back.
 *
 * ── Retrying a busy player ─────────────────────────────────────────────────
 *
 * A form opened on the same tick a player closes chat or another form is
 * refused as busy — `FormCancelationReason.UserBusy` for an action form,
 * `DataDrivenScreenClosedReason.UserBusy` for a data-driven one. Both are
 * retried briefly. A data-driven form is rebuilt for each attempt rather than
 * shown twice, so no attempt inherits a half-written observable from the last.
 */

import { system } from '@minecraft/server';
import {
  ActionFormData,
  CustomForm,
  DataDrivenScreenClosedReason,
  FormCancelationReason,
  ObservableBoolean,
  ObservableNumber,
  ObservableString,
  TextFilteringError,
} from '@minecraft/server-ui';
import { buttonText, errorMsg, wrapText } from './format.js';
import { TEXT } from './text.js';

/** How long to keep retrying a form while the player has a screen open. */
const BUSY_RETRY_TICKS = 10;
const BUSY_MAX_ATTEMPTS = 20;

/** How often a live screen re-renders while it is open, in ticks. */
const LIVE_REFRESH_TICKS = 20;

/** Every input observable is written by the client. */
const CLIENT_WRITABLE = { clientWritable: true };

/** @typedef {import('@minecraft/server').Player} Player */

/**
 * Waits a number of ticks.
 *
 * @param {number} ticks
 * @returns {Promise<void>}
 */
function delay(ticks) {
  return new Promise((resolve) => system.runTimeout(() => resolve(), ticks));
}

/**
 * Whether an action form failed only because the player had another screen
 * open.
 *
 * @param {import('@minecraft/server-ui').FormResponse} response
 * @returns {boolean}
 */
function isBusy(response) {
  return response.canceled && response.cancelationReason === FormCancelationReason.UserBusy;
}

/**
 * Builds and shows a data-driven form, rebuilding and retrying while the
 * player is busy.
 *
 * @template T
 * @param {() => { form: CustomForm, state: T }} build makes a fresh form and
 *   whatever per-attempt state its callbacks write into
 * @returns {Promise<{ reason: DataDrivenScreenClosedReason, state: T }>}
 */
async function presentDataDriven(build) {
  let built = build();
  let reason = await built.form.show();
  for (
    let attempt = 0;
    attempt < BUSY_MAX_ATTEMPTS && reason === DataDrivenScreenClosedReason.UserBusy;
    attempt += 1
  ) {
    await delay(BUSY_RETRY_TICKS);
    built = build();
    reason = await built.form.show();
  }
  return { reason, state: built.state };
}

/**
 * Closes a data-driven form from inside one of its own callbacks.
 *
 * `close()` throws when the form is not showing, which can happen if the
 * player dismissed it in the same moment; there is nothing left to close then.
 *
 * @param {CustomForm} form
 */
function closeQuietly(form) {
  try {
    form.close();
  } catch {
    // Already closed.
  }
}

// ── Action forms ──────────────────────────────────────────────────────────

/**
 * Shows an action form, retrying while the player is busy.
 *
 * Accepts either a raw `ActionFormData` or one of the builders {@link action}
 * returns, so a screen can be handed to it whichever way it was assembled.
 *
 * @param {ActionFormData | ActionBuilder} form
 * @param {Player} player
 * @returns {Promise<import('@minecraft/server-ui').ActionFormResponse>}
 */
export async function showAction(form, player) {
  const real = 'raw' in form ? form.raw : form;
  let response = await real.show(player);
  for (let attempt = 0; attempt < BUSY_MAX_ATTEMPTS && isBusy(response); attempt += 1) {
    await delay(BUSY_RETRY_TICKS);
    response = await real.show(player);
  }
  return response;
}

/**
 * An action form whose button labels are re-coloured for the button panel.
 *
 * @typedef {object} ActionBuilder
 * @property {ActionFormData} raw
 * @property {(text: string) => ActionBuilder} title
 * @property {(text: string) => ActionBuilder} body
 * @property {(text: string) => ActionBuilder} header
 * @property {(text: string) => ActionBuilder} label
 * @property {() => ActionBuilder} divider
 * @property {(label: string, icon?: string) => ActionBuilder} button
 * @property {(player: Player) =>
 *   Promise<import('@minecraft/server-ui').ActionFormResponse>} show
 */

/**
 * Builds an action form.
 *
 * The only thing this adds over `new ActionFormData()` is that every button
 * label passes through {@link buttonText} on its way in. Doing it here rather
 * than at each call site is what makes the rule hold for labels assembled at
 * runtime — a clan name in the colour its leader chose, a war standing, a
 * member row — which are exactly the ones a catalogue pass would have missed.
 *
 * @returns {ActionBuilder}
 */
export function action() {
  const form = new ActionFormData();

  /** @type {ActionBuilder} */
  const api = {
    raw: form,
    title(text) {
      form.title(text);
      return api;
    },
    body(text) {
      form.body(text);
      return api;
    },
    button(label, icon) {
      form.button(buttonText(label), icon);
      return api;
    },
    // Content elements render in the order they are added, so one of these
    // placed after the last button lands below it rather than above the lot.
    // A header is the only text an action form draws larger than body text.
    header(text) {
      form.header(wrapText(text));
      return api;
    },
    label(text) {
      form.label(wrapText(text));
      return api;
    },
    divider() {
      form.divider();
      return api;
    },
    show(player) {
      return showAction(form, player);
    },
  };
  return api;
}

// ── Input forms ───────────────────────────────────────────────────────────

/**
 * Reads a form's current values by the key each input was given. Used both for
 * the final answers and, while the form is open, by `shownWhen` conditions.
 *
 * @typedef {object} Answers
 * @property {(key: string, fallback?: boolean) => boolean} bool
 * @property {(key: string, fallback?: number) => number} num
 * @property {(key: string, fallback?: string) => string} str
 */

/**
 * A form's answers once it has closed. `canceled` is true when the player
 * closed it without saving, and when a typed name was refused by the text
 * filter; every reader then returns its fallback.
 *
 * @typedef {Answers & { canceled: boolean }} ModalResult
 */

/**
 * Decides whether an element is drawn, from the form's current values. It is
 * re-run every time any input changes.
 *
 * @typedef {(answers: Answers) => boolean} ShownWhen
 */

/**
 * @typedef {{ shownWhen?: ShownWhen }} ElementOptions
 * @typedef {ElementOptions & { defaultValue?: boolean }} ToggleOptions
 * @typedef {ElementOptions & { defaultValue?: number, valueStep?: number }} SliderOptions
 * @typedef {ElementOptions & { defaultValueIndex?: number }} DropdownOptions
 * @typedef {ElementOptions & { defaultValue?: string, filter?: boolean }} TextFieldOptions
 */

/**
 * One recorded element of an input form. The builder records these and
 * {@link modal}'s `show` turns them into a fresh `CustomForm` on every attempt.
 *
 * @typedef {(
 *   | { kind: 'header' | 'label', text: string, shownWhen?: ShownWhen }
 *   | { kind: 'divider', shownWhen?: ShownWhen }
 *   | { kind: 'toggle', key: string, label: string, options: ToggleOptions }
 *   | { kind: 'slider', key: string, label: string, min: number, max: number,
 *       options: SliderOptions }
 *   | { kind: 'dropdown', key: string, label: string, items: string[],
 *       options: DropdownOptions }
 *   | { kind: 'textField', key: string, label: string, placeholder: string,
 *       options: TextFieldOptions }
 * )} Spec
 */

/**
 * @typedef {ObservableBoolean | ObservableNumber | ObservableString} InputObservable
 */

/**
 * Builds an {@link Answers} reader over a set of live observables.
 *
 * @param {Map<string, InputObservable>} inputs
 * @returns {Answers}
 */
function readerOver(inputs) {
  return {
    bool: (key, fallback = false) => {
      const input = inputs.get(key);
      return input === undefined ? fallback : Boolean(input.getData());
    },
    num: (key, fallback = 0) => {
      const input = inputs.get(key);
      const value = input === undefined ? NaN : Number(input.getData());
      return Number.isFinite(value) ? value : fallback;
    },
    str: (key, fallback = '') => {
      const input = inputs.get(key);
      return input === undefined ? fallback : String(input.getData());
    },
  };
}

/** @type {ModalResult} */
const CANCELED = {
  canceled: true,
  bool: (_key, fallback = false) => fallback,
  num: (_key, fallback = 0) => fallback,
  str: (_key, fallback = '') => fallback,
};

/**
 * Whether the platform text filter would change what a player typed.
 *
 * The filter answers with the filtered text, or with a list of reasons it could
 * not filter: the player switched filtering off, or the service could not be
 * reached (an offline world, for instance). Those cases accept the text as
 * typed, because refusing every name while the service is down would make clans
 * impossible to create offline.
 *
 * @param {ObservableString} input
 * @param {Player} player
 * @returns {Promise<boolean>} true when the filter altered the text
 */
async function alteredByFilter(input, player) {
  const typed = input.getData();
  if (typed.trim() === '') return false;
  try {
    const result = await input.getFilteredText(player);
    if (typeof result !== 'string') {
      if (!result.every((reason) => reason === TextFilteringError.DisabledByPlayer)) {
        console.warn(`[sigil] text filter unavailable: ${result.join(', ')}`);
      }
      return false;
    }
    return result !== typed;
  } catch (err) {
    console.warn(`[sigil] text filter failed: ${err}`);
    return false;
  }
}

/**
 * Builds an input form whose answers are read by name.
 *
 * Every input takes a `key` as its first argument; `header`, `label` and
 * `divider` take none, because they produce no answer to read. Any element may
 * carry a `shownWhen` condition, which hides it while the condition is false
 * and is re-evaluated as the player edits the form.
 *
 * The form ends in the submit button and a close button. Only the submit
 * button saves; closing any other way reads as cancelled.
 *
 * Text fields are passed through the platform text filter on submit unless
 * built with `filter: false`. A field the filter would change refuses the whole
 * form: the player is told why, and the screen reads as cancelled.
 *
 * @param {string} title
 */
export function modal(title) {
  /** @type {Spec[]} */
  const specs = [];
  let submitLabel = TEXT.menu.save;

  const api = {
    /**
     * @param {string} text
     * @param {ElementOptions} [options]
     */
    header(text, options) {
      specs.push({ kind: 'header', text, shownWhen: options?.shownWhen });
      return api;
    },
    /**
     * @param {string} text
     * @param {ElementOptions} [options]
     */
    label(text, options) {
      specs.push({ kind: 'label', text, shownWhen: options?.shownWhen });
      return api;
    },
    /**
     * @param {ElementOptions} [options]
     */
    divider(options) {
      specs.push({ kind: 'divider', shownWhen: options?.shownWhen });
      return api;
    },
    /**
     * @param {string} key
     * @param {string} label
     * @param {ToggleOptions} [options]
     */
    toggle(key, label, options) {
      specs.push({ kind: 'toggle', key, label, options: options ?? {} });
      return api;
    },
    /**
     * @param {string} key
     * @param {string} label
     * @param {number} min
     * @param {number} max
     * @param {SliderOptions} [options]
     */
    slider(key, label, min, max, options) {
      specs.push({ kind: 'slider', key, label, min, max, options: options ?? {} });
      return api;
    },
    /**
     * @param {string} key
     * @param {string} label
     * @param {string[]} items
     * @param {DropdownOptions} [options]
     */
    dropdown(key, label, items, options) {
      specs.push({ kind: 'dropdown', key, label, items, options: options ?? {} });
      return api;
    },
    /**
     * The placeholder is shown as an example beneath the field: data-driven
     * text fields have no in-field placeholder.
     *
     * @param {string} key
     * @param {string} label
     * @param {string} placeholder
     * @param {TextFieldOptions} [options]
     */
    textField(key, label, placeholder, options) {
      specs.push({ kind: 'textField', key, label, placeholder, options: options ?? {} });
      return api;
    },
    /**
     * @param {string} text
     */
    submitButton(text) {
      submitLabel = text;
      return api;
    },
    /**
     * @param {Player} player
     * @returns {Promise<ModalResult>}
     */
    async show(player) {
      const { state } = await presentDataDriven(() => build(player));
      if (!state.submitted) return CANCELED;

      for (const input of state.filtered) {
        if (await alteredByFilter(input, player)) {
          player.sendMessage(errorMsg(TEXT.menu.textFilterRefused));
          return CANCELED;
        }
      }

      return { canceled: false, ...readerOver(state.inputs) };
    },
  };

  /**
   * Turns the recorded specs into a fresh form.
   *
   * @param {Player} player
   */
  function build(player) {
    const form = new CustomForm(player, title);
    /** @type {Map<string, InputObservable>} */
    const inputs = new Map();
    /** @type {ObservableString[]} */
    const filtered = [];
    /** @type {Array<{ visible: ObservableBoolean, test: ShownWhen }>} */
    const conditional = [];
    const state = { submitted: false, inputs, filtered };

    /**
     * The visibility observable for an element, or undefined when it is
     * always drawn.
     *
     * @param {ShownWhen | undefined} test
     */
    const visibility = (test) => {
      if (!test) return undefined;
      const visible = new ObservableBoolean(true);
      conditional.push({ visible, test });
      return visible;
    };

    for (const spec of specs) {
      switch (spec.kind) {
        case 'header':
          form.header(wrapText(spec.text), { visible: visibility(spec.shownWhen) });
          break;
        case 'label':
          // Labels do not wrap themselves, so an over-long sentence would run
          // off the panel. Breaking it here covers every form at once.
          form.label(wrapText(spec.text), { visible: visibility(spec.shownWhen) });
          break;
        case 'divider':
          form.divider({ visible: visibility(spec.shownWhen) });
          break;
        case 'toggle': {
          const value = new ObservableBoolean(spec.options.defaultValue ?? false, CLIENT_WRITABLE);
          inputs.set(spec.key, value);
          form.toggle(wrapText(spec.label), value, {
            visible: visibility(spec.options.shownWhen),
          });
          break;
        }
        case 'slider': {
          const value = new ObservableNumber(spec.options.defaultValue ?? spec.min, CLIENT_WRITABLE);
          inputs.set(spec.key, value);
          form.slider(wrapText(spec.label), value, spec.min, spec.max, {
            step: spec.options.valueStep,
            visible: visibility(spec.options.shownWhen),
          });
          break;
        }
        case 'dropdown': {
          const value = new ObservableNumber(spec.options.defaultValueIndex ?? 0, CLIENT_WRITABLE);
          inputs.set(spec.key, value);
          form.dropdown(
            wrapText(spec.label),
            value,
            spec.items.map((label, index) => ({ label, value: index })),
            { visible: visibility(spec.options.shownWhen) },
          );
          break;
        }
        case 'textField': {
          const value = new ObservableString(spec.options.defaultValue ?? '', CLIENT_WRITABLE);
          inputs.set(spec.key, value);
          if (spec.options.filter !== false) filtered.push(value);
          form.textField(wrapText(spec.label), value, {
            description: spec.placeholder === '' ? undefined : TEXT.menu.textFieldExample(spec.placeholder),
            visible: visibility(spec.options.shownWhen),
          });
          break;
        }
      }
    }

    form.button(buttonText(submitLabel), () => {
      state.submitted = true;
      closeQuietly(form);
    });
    form.closeButton();

    if (conditional.length > 0) {
      const answers = readerOver(inputs);
      const refresh = () => {
        for (const { visible, test } of conditional) visible.setData(test(answers));
      };
      refresh();
      for (const input of inputs.values()) {
        /** @type {{ subscribe: (callback: () => void) => unknown }} */ (input).subscribe(refresh);
      }
    }

    return { form, state };
  }

  return api;
}

// ── Live screens ──────────────────────────────────────────────────────────

/**
 * Shows read-only text that re-renders while the form is open.
 *
 * `render` is called once to draw the screen and then every second until the
 * player closes it, so a figure that changes in the world changes on screen
 * without the player reopening anything.
 *
 * @param {Player} player
 * @param {string} title
 * @param {() => string} render the body text as it stands now
 * @returns {Promise<void>}
 */
export async function showLive(player, title, render) {
  /** @type {number | undefined} */
  let runId;

  try {
    await presentDataDriven(() => {
      const form = new CustomForm(player, title);
      const body = new ObservableString(wrapText(render()));
      form.label(body).closeButton();

      if (runId !== undefined) system.clearRun(runId);
      runId = system.runInterval(() => {
        if (!form.isShowing()) return;
        body.setData(wrapText(render()));
      }, LIVE_REFRESH_TICKS);

      return { form, state: undefined };
    });
  } finally {
    if (runId !== undefined) system.clearRun(runId);
  }
}

// ── List picker ───────────────────────────────────────────────────────────

/** Above this many candidates, a picker offers a search field. */
const PICKER_SEARCH_THRESHOLD = 40;

/** Items shown on one page of a list. */
const PICKER_PAGE_SIZE = 40;

/**
 * Chooses one item from a list, on a single screen that filters as the player
 * types and pages in place.
 *
 * The form is laid out once: a body line, a search field when the list is
 * long enough to need one, a fixed row of item buttons, a paging row, and Back.
 * Searching and paging rewrite the labels and visibility of those buttons
 * through their observables rather than opening another form, so the player
 * never leaves the screen until they choose, go back or close it.
 *
 * Item buttons come first and paging and navigation after them, so an item's
 * position never shifts under someone part-way through reading the page.
 *
 * @template T
 * @param {Player} player
 * @param {object} options
 * @param {string} options.title
 * @param {string} options.body
 * @param {T[]} options.items
 * @param {(item: T) => string} options.describe  the button label
 * @param {(item: T) => string} [options.match]   text a search term is tested against
 * @param {boolean} options.hasBack  adds a Back button
 * @returns {Promise<T | undefined>} undefined when the player left without choosing
 */
export async function pick(player, { title, body, items, describe, match, hasBack }) {
  const searchable = match !== undefined && items.length > PICKER_SEARCH_THRESHOLD;
  const slots = Math.min(PICKER_PAGE_SIZE, items.length);
  const paged = items.length > PICKER_PAGE_SIZE;

  const { state } = await presentDataDriven(() => {
    const form = new CustomForm(player, title);
    /** @type {{ chosen: T | undefined }} */
    const state = { chosen: undefined };

    const query = new ObservableString('', CLIENT_WRITABLE);
    const bodyText = new ObservableString(body);
    const noMatch = new ObservableString('');
    const noMatchVisible = new ObservableBoolean(false);
    const slotLabels = Array.from({ length: slots }, () => new ObservableString(''));
    const slotVisible = Array.from({ length: slots }, () => new ObservableBoolean(false));
    const previousVisible = new ObservableBoolean(false);
    const nextVisible = new ObservableBoolean(false);

    let page = 0;
    /** @type {T[]} */
    let slice = [];

    const render = () => {
      const term = query.getData().trim().toLowerCase();
      const list =
        searchable && term !== '' && match
          ? items.filter((item) => match(item).toLowerCase().includes(term))
          : items;
      const pages = Math.max(1, Math.ceil(list.length / PICKER_PAGE_SIZE));
      page = Math.min(Math.max(page, 0), pages - 1);
      slice = list.slice(page * PICKER_PAGE_SIZE, (page + 1) * PICKER_PAGE_SIZE);

      bodyText.setData(
        wrapText(pages > 1 ? TEXT.menu.pickerPageOf(body, page + 1, pages, list.length) : body),
      );
      noMatchVisible.setData(list.length === 0);
      noMatch.setData(list.length === 0 ? TEXT.menu.pickerNoMatch(query.getData().trim()) : '');
      slotLabels.forEach((label, index) => {
        const item = slice[index];
        label.setData(item === undefined ? '' : buttonText(describe(item)));
        slotVisible[index].setData(item !== undefined);
      });
      previousVisible.setData(page > 0);
      nextVisible.setData(page < pages - 1);
    };

    form.label(bodyText);
    if (searchable) {
      form.label(wrapText(TEXT.menu.pickerSearchHint(items.length)));
      form.textField(TEXT.menu.pickerSearchLabel, query, {
        description: TEXT.menu.pickerSearchPlaceholder,
      });
      query.subscribe(() => {
        page = 0;
        render();
      });
    }
    form.label(noMatch, { visible: noMatchVisible });

    slotLabels.forEach((label, index) => {
      form.button(
        label,
        () => {
          state.chosen = slice[index];
          closeQuietly(form);
        },
        { visible: slotVisible[index] },
      );
    });

    if (paged) {
      form.multiButtonRow([
        {
          label: buttonText(TEXT.menu.pickerPrevious),
          onClick: () => {
            page -= 1;
            render();
          },
          options: { visible: previousVisible },
        },
        {
          label: buttonText(TEXT.menu.pickerNext),
          onClick: () => {
            page += 1;
            render();
          },
          options: { visible: nextVisible },
        },
      ]);
    }

    if (hasBack) form.button(buttonText(TEXT.menu.back), () => closeQuietly(form));
    form.closeButton();

    render();
    return { form, state };
  });

  return state.chosen;
}
