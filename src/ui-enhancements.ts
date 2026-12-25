const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
const MODAL_CLOSE_MS = 240;
const MODAL_RESIZE_MS = 280;
const PERIOD_SLIDE_MS = 290;
const PERIOD_ORDER = ["dia", "semana", "mês", "ano"] as const;

let initialized = false;

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isIosWebKit(): boolean {
  return CSS.supports("-webkit-touch-callout", "none");
}

/* --------------------------------------------------------------------------
   1. Modais: saída suave com escala/opacidade e redimensionamento sem saltos
   -------------------------------------------------------------------------- */
function setupDialogs(): void {
  const nativeShowModal = HTMLDialogElement.prototype.showModal;
  const nativeClose = HTMLDialogElement.prototype.close;

  const closingState = new WeakMap<HTMLDialogElement, { timer: number }>();

  function cancelClosing(dialog: HTMLDialogElement): void {
    const state = closingState.get(dialog);
    if (state) {
      window.clearTimeout(state.timer);
      closingState.delete(dialog);
    }
    dialog.classList.remove("is-closing");
    delete dialog.dataset.closing;
  }

  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement): void {
    cancelClosing(this);
    this.style.height = "";
    this.style.overflow = "";
    nativeShowModal.call(this);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (this.open && !this.dataset.closing) {
          this.dataset.resizeReady = "true";
        }
      });
    });
  };

  HTMLDialogElement.prototype.close = function (
    this: HTMLDialogElement,
    returnValue?: string,
  ): void {
    if (!this.open || prefersReducedMotion()) {
      cancelClosing(this);
      delete this.dataset.resizeReady;
      nativeClose.call(this, returnValue);
      return;
    }
    if (closingState.has(this)) {
      return;
    }
    if (returnValue !== undefined) {
      this.returnValue = returnValue;
    }
    this.classList.add("is-closing");
    this.dataset.closing = "true";
    delete this.dataset.resizeReady;

    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      this.removeEventListener("transitionend", onEnd);
      cancelClosing(this);
      if (this.open) {
        nativeClose.call(this, returnValue);
      }
    };
    const onEnd = (event: TransitionEvent): void => {
      if (event.target === this && event.propertyName === "opacity") {
        finish();
      }
    };
    this.addEventListener("transitionend", onEnd);
    const timer = window.setTimeout(finish, MODAL_CLOSE_MS + 80);
    closingState.set(this, { timer });
  };

  // Tecla Escape e clique fora (backdrop) com animação de fechamento
  document.addEventListener(
    "cancel",
    (event) => {
      const target = event.target;
      if (target instanceof HTMLDialogElement && target.open && !prefersReducedMotion()) {
        event.preventDefault();
        target.close();
      }
    },
    true,
  );

  // Redimensionamento suave ao trocar abas/campos/mensagens dentro de qualquer modal
  const lastHeights = new WeakMap<HTMLDialogElement, number>();
  const heightAnims = new WeakMap<HTMLDialogElement, Animation>();
  const queued = new WeakSet<HTMLDialogElement>();

  function animateDialogHeight(dialog: HTMLDialogElement): void {
    if (
      !dialog.open ||
      dialog.dataset.closing ||
      !dialog.dataset.resizeReady ||
      prefersReducedMotion()
    ) {
      return;
    }

    const activeAnim = heightAnims.get(dialog);
    const fromHeight = activeAnim
      ? dialog.getBoundingClientRect().height
      : (lastHeights.get(dialog) ?? dialog.getBoundingClientRect().height);
    activeAnim?.cancel();

    dialog.style.height = "auto";
    const toHeight = dialog.getBoundingClientRect().height;
    dialog.style.height = "";

    if (fromHeight <= 0 || Math.abs(toHeight - fromHeight) < 2) {
      lastHeights.set(dialog, toHeight);
      return;
    }

    dialog.style.overflow = "hidden";
    const anim = dialog.animate(
      [{ height: `${fromHeight}px` }, { height: `${toHeight}px` }],
      { duration: MODAL_RESIZE_MS, easing: EASE_OUT },
    );
    heightAnims.set(dialog, anim);
    anim.onfinish = () => {
      if (heightAnims.get(dialog) === anim) {
        heightAnims.delete(dialog);
        dialog.style.overflow = "";
        dialog.style.height = "";
        lastHeights.set(dialog, dialog.getBoundingClientRect().height);
      }
    };
    anim.oncancel = () => {
      if (heightAnims.get(dialog) === anim) {
        heightAnims.delete(dialog);
        dialog.style.overflow = "";
      }
    };
  }

  function scheduleResize(dialog: HTMLDialogElement): void {
    if (queued.has(dialog)) return;
    queued.add(dialog);
    queueMicrotask(() => {
      queued.delete(dialog);
      animateDialogHeight(dialog);
    });
  }

  const dialogs = Array.from(
    document.querySelectorAll<HTMLDialogElement>("dialog.transaction-dialog"),
  );

  for (const dialog of dialogs) {
    const inner = dialog.firstElementChild as HTMLElement | null;
    if (inner) {
      const resizeObserver = new ResizeObserver(() => {
        if (dialog.open && !dialog.dataset.closing && !heightAnims.has(dialog)) {
          lastHeights.set(dialog, dialog.getBoundingClientRect().height);
        }
      });
      resizeObserver.observe(inner);
    }

    const mutationObserver = new MutationObserver(() => scheduleResize(dialog));
    mutationObserver.observe(dialog, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["hidden", "data-mode", "disabled"],
    });

    dialog.addEventListener("change", () => scheduleResize(dialog));
    dialog.addEventListener("input", () => scheduleResize(dialog));

    // Garante que botões Cancelar recém-adicionados fechem o modal corretamente
    dialog
      .querySelectorAll<HTMLButtonElement>(".dialog-cancel")
      .forEach((button) => {
        button.addEventListener("click", () => {
          if (dialog.open) {
            dialog.close();
          }
        });
      });

    dialog.addEventListener("click", (event) => {
      if (event.target === dialog && dialog.open) {
        dialog.close();
      }
    });
  }

  // Transição direcional entre "Categoria única" e "Copiar mês anterior" no modal de Orçamentos
  const budgetModeToggle = document.getElementById("budget-mode-toggle");
  const singleFields = document.getElementById("budget-single-fields");
  const copyFields = document.getElementById("budget-copy-fields");
  if (budgetModeToggle && singleFields && copyFields) {
    let previousMode = budgetModeToggle.dataset.mode ?? "single";
    const modeObserver = new MutationObserver(() => {
      const nextMode = budgetModeToggle.dataset.mode ?? "single";
      if (nextMode === previousMode || prefersReducedMotion()) {
        previousMode = nextMode;
        return;
      }
      const dir = nextMode === "copy" ? 1 : -1;
      previousMode = nextMode;
      const incoming = nextMode === "copy" ? copyFields : singleFields;
      if (!incoming.hidden) {
        incoming.animate(
          [
            { opacity: 0, transform: `translateX(${dir * 16}px)` },
            { opacity: 1, transform: "translateX(0)" },
          ],
          { duration: MODAL_RESIZE_MS, easing: EASE_OUT },
        );
      }
    });
    modeObserver.observe(budgetModeToggle, {
      attributes: true,
      attributeFilter: ["data-mode"],
    });
  }
}

/* --------------------------------------------------------------------------
   2. Indicador deslizante nas navegações (.side-nav, .mobile-nav) e toggles
   -------------------------------------------------------------------------- */
function attachSlidingIndicator(
  container: HTMLElement,
  indicatorClass: string,
  activeSelector: string,
  attributeFilter: string[],
): void {
  if (container.querySelector(`.${indicatorClass}`)) {
    return;
  }
  const indicator = document.createElement("span");
  indicator.className = indicatorClass;
  indicator.setAttribute("aria-hidden", "true");
  container.prepend(indicator);
  container.classList.add("has-indicator");

  let placedOnce = false;

  function reposition(): void {
    const active = container.querySelector<HTMLElement>(activeSelector);
    if (!active || active.hidden) {
      indicator.style.opacity = "0";
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (containerRect.width === 0 || activeRect.width === 0 || activeRect.height === 0) {
      indicator.style.opacity = "0";
      return;
    }

    const x =
      activeRect.left - containerRect.left - container.clientLeft + container.scrollLeft;
    const y =
      activeRect.top - containerRect.top - container.clientTop + container.scrollTop;

    if (!placedOnce || prefersReducedMotion()) {
      indicator.style.transition = "none";
      indicator.style.width = `${activeRect.width}px`;
      indicator.style.height = `${activeRect.height}px`;
      indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      indicator.style.opacity = "1";
      indicator.getBoundingClientRect();
      requestAnimationFrame(() => {
        indicator.style.transition = "";
      });
      placedOnce = true;
      return;
    }

    indicator.style.width = `${activeRect.width}px`;
    indicator.style.height = `${activeRect.height}px`;
    indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    indicator.style.opacity = "1";
  }

  const mutationObserver = new MutationObserver(() => {
    requestAnimationFrame(reposition);
  });
  mutationObserver.observe(container, {
    subtree: true,
    attributes: true,
    attributeFilter,
  });

  const resizeObserver = new ResizeObserver(reposition);
  resizeObserver.observe(container);

  window.addEventListener("hashchange", () => requestAnimationFrame(reposition));
  window.addEventListener("popstate", () => requestAnimationFrame(reposition));
  window.addEventListener("resize", reposition);

  requestAnimationFrame(reposition);
}

function setupSlidingIndicators(): void {
  document
    .querySelectorAll<HTMLElement>(".side-nav, .mobile-nav")
    .forEach((nav) =>
      attachSlidingIndicator(
        nav,
        "nav-active-indicator",
        'a.current, a[aria-current="page"]',
        ["class", "aria-current", "hidden"],
      ),
    );

  document
    .querySelectorAll<HTMLElement>(".analytics-range-toggle")
    .forEach((group) =>
      attachSlidingIndicator(
        group,
        "range-toggle-indicator",
        'button[aria-pressed="true"]',
        ["aria-pressed", "class"],
      ),
    );
}

/* --------------------------------------------------------------------------
   3. Dashboard: directional slide ao alternar dia / semana / mês / ano
   -------------------------------------------------------------------------- */
function setupPeriodDirectionalSlides(): void {
  document.addEventListener(
    "click",
    (event) => {
      if (prefersReducedMotion()) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const card = target.closest<HTMLElement>("[data-period-toggle]");
      if (!card) return;

      const body = card.querySelector<HTMLElement>(".period-card-body");
      const labelEl = card.querySelector<HTMLElement>("[data-period-label]");
      if (!body) return;

      // Remove ghosts anteriores em caso de cliques rápidos
      card.querySelectorAll("[data-slide-ghost]").forEach((el) => el.remove());

      const prevText = labelEl?.textContent?.trim().toLocaleLowerCase("pt-BR") ?? "";
      const prevIdx = PERIOD_ORDER.indexOf(prevText as (typeof PERIOD_ORDER)[number]);

      const cardRect = card.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      const ghost = body.cloneNode(true) as HTMLElement;
      ghost.dataset.slideGhost = "true";
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.position = "absolute";
      ghost.style.pointerEvents = "none";
      ghost.style.margin = "0";
      ghost.style.left = `${bodyRect.left - cardRect.left - card.clientLeft}px`;
      ghost.style.top = `${bodyRect.top - cardRect.top - card.clientTop}px`;
      ghost.style.width = `${bodyRect.width}px`;
      ghost.style.height = `${bodyRect.height}px`;

      requestAnimationFrame(() => {
        const nextText = labelEl?.textContent?.trim().toLocaleLowerCase("pt-BR") ?? "";
        const nextIdx = PERIOD_ORDER.indexOf(nextText as (typeof PERIOD_ORDER)[number]);
        if (nextText === prevText && ghost.textContent === body.textContent) {
          return;
        }

        const isBackward =
          prevIdx >= 0 &&
          nextIdx >= 0 &&
          nextIdx < prevIdx &&
          !(prevIdx === PERIOD_ORDER.length - 1 && nextIdx === 0);
        const dir = isBackward ? -1 : 1;

        card.append(ghost);
        const outAnim = ghost.animate(
          [
            { opacity: 1, transform: "translateX(0)" },
            { opacity: 0, transform: `translateX(${-dir * 32}px)` },
          ],
          { duration: PERIOD_SLIDE_MS - 40, easing: EASE_OUT },
        );
        outAnim.onfinish = () => ghost.remove();
        outAnim.oncancel = () => ghost.remove();

        body.animate(
          [
            { opacity: 0, transform: `translateX(${dir * 32}px)` },
            { opacity: 1, transform: "translateX(0)" },
          ],
          { duration: PERIOD_SLIDE_MS, easing: EASE_OUT },
        );

        labelEl?.animate(
          [
            { opacity: 0, transform: `translateX(${dir * 16}px)` },
            { opacity: 1, transform: "translateX(0)" },
          ],
          { duration: PERIOD_SLIDE_MS - 30, easing: EASE_OUT },
        );
      });
    },
    true,
  );
}

/* --------------------------------------------------------------------------
   4. Rubber banding suave nas bordas de áreas roláveis (não-iOS)
   -------------------------------------------------------------------------- */
function attachRubberBand(
  scroller: HTMLElement,
  axis: "x" | "y",
  resolveTarget: () => HTMLElement | null,
): void {
  let pull = 0;
  let resetTimer: number | undefined;
  let clearTimer: number | undefined;

  function applyOffset(delta: number): void {
    const target = resolveTarget();
    if (!target) return;
    window.clearTimeout(clearTimer);
    pull = Math.max(-180, Math.min(180, pull + delta));
    const damped = Math.sign(pull) * 26 * Math.tanh(Math.abs(pull) / 130);
    target.style.transition = "none";
    target.style.transform =
      axis === "y"
        ? `translate3d(0, ${damped.toFixed(2)}px, 0)`
        : `translate3d(${damped.toFixed(2)}px, 0, 0)`;

    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      pull = 0;
      target.style.transition = `transform 420ms ${EASE_OUT}`;
      target.style.transform = "translate3d(0, 0, 0)";
      clearTimer = window.setTimeout(() => {
        target.style.transition = "";
        target.style.transform = "";
      }, 440);
    }, 100);
  }

  scroller.addEventListener(
    "wheel",
    (event) => {
      if (prefersReducedMotion()) return;
      if (axis === "y") {
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        const atTop = scroller.scrollTop <= 0 && event.deltaY < 0;
        const atBottom =
          scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 &&
          event.deltaY > 0;
        if (atTop || atBottom) {
          applyOffset(-event.deltaY * 0.45);
        }
      } else {
        if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
        const atLeft = scroller.scrollLeft <= 0 && event.deltaX < 0;
        const atRight =
          scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 1 &&
          event.deltaX > 0;
        if (atLeft || atRight) {
          applyOffset(-event.deltaX * 0.45);
        }
      }
    },
    { passive: true },
  );
}

function setupRubberBanding(): void {
  if (isIosWebKit() || prefersReducedMotion()) {
    return;
  }

  const mainScroller = document.getElementById("main-content");
  if (mainScroller) {
    attachRubberBand(mainScroller, "y", () =>
      mainScroller.querySelector<HTMLElement>(".app-page:not([hidden]) > .page-wrap"),
    );
  }

  document
    .querySelectorAll<HTMLDialogElement>("dialog.transaction-dialog")
    .forEach((dialog) => {
      attachRubberBand(
        dialog,
        "y",
        () => dialog.firstElementChild as HTMLElement | null,
      );
    });

  document
    .querySelectorAll<HTMLElement>(
      ".flow-chart-scroll, .analytics-chart-scroll, .transaction-table",
    )
    .forEach((scroller) => {
      attachRubberBand(
        scroller,
        "x",
        () => scroller.firstElementChild as HTMLElement | null,
      );
    });
}

export function initializeUiEnhancements(): void {
  if (initialized) {
    return;
  }
  initialized = true;
  setupDialogs();
  setupSlidingIndicators();
  setupPeriodDirectionalSlides();
  setupRubberBanding();
}