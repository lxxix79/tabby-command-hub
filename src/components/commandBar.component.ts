import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core'
import { Subscription } from 'rxjs'
import {
  COLOR_PRESETS,
  CommandGroup,
  CommandItem,
  SendTarget,
  VariableDef,
  extractVariables,
  getCommandTileStyle,
  substituteVariables,
} from '../models'
import { CommandHubService } from '../services/commandHub.service'

interface ContextMenuState {
  visible: boolean
  x: number
  y: number
  cmd: CommandItem | null
}

@Component({
  selector: 'tabby-command-hub-bar',
  template: `
    <div
      class="ch-wrapper"
      *ngIf="hub.store.enabled"
      [class.ch-compact]="hub.store.compactMode"
      (keydown)="onUiKeydown($event)"
      (keyup)="onUiKeyup($event)"
      (focusin)="onUiFocusIn($event)"
      (focusout)="onUiFocusOut($event)"
    >
      <div
        class="ch-collapsed-bar"
        *ngIf="hub.store.collapsed"
        (click)="hub.toggleCollapsed()"
        [title]="hub.t('expandTip')"
      >
        <span class="ch-brand">Command Hub</span>
        <span class="ch-collapsed-meta">{{ hub.activeGroup.name }} · {{ hub.activeGroup.commands.length }}</span>
        <span class="ch-expand-hint">
          <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="4 10 8 6 12 10"></polyline>
          </svg>
          {{ hub.t('expandHint') }}
        </span>
      </div>

      <ng-container *ngIf="!hub.store.collapsed">
        <div class="ch-dock-bar">
          <div class="ch-left-controls">
            <div class="ch-group-dropdown-wrap" (click)="$event.stopPropagation()">
              <button
                class="ch-group-btn"
                [class.drag-hover]="dragOverGroupSelector"
                (click)="toggleGroupMenu()"
                (dragover)="onGroupSelectorDragOver($event)"
                (dragleave)="onGroupSelectorDragLeave()"
                [title]="hub.activeGroup.matchPattern ? hub.activeGroup.name + ' (' + hub.t('autoMatchPrefix') + ': ' + hub.activeGroup.matchPattern + ')' : hub.activeGroup.name"
              >
                <span class="ch-group-btn-text">{{ hub.activeGroup.name }}</span>
                <svg class="ch-chevron-svg" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="4 6 8 10 12 6"></polyline>
                </svg>
              </button>

              <div class="ch-glass-popover ch-group-menu" *ngIf="groupMenuOpen">
                <div class="ch-group-menu-hint" *ngIf="dragCmdId">{{ hub.t('groupMenuHint') }}</div>
                <div
                  *ngFor="let grp of hub.store.groups"
                  class="ch-group-menu-item"
                  [class.active]="grp.id === hub.activeGroup.id"
                  [class.drag-target]="dragOverGroupId === grp.id"
                  (click)="selectGroupFromMenu(grp)"
                  (dragover)="onGroupDragOver($event, grp)"
                  (dragleave)="onGroupDragLeave(grp)"
                  (drop)="onGroupDrop($event, grp)"
                >
                  <span class="ch-gm-name">{{ grp.name }}</span>
                  <span class="ch-gm-count">{{ grp.commands.length }}</span>
                </div>
                <div class="ch-glass-sep"></div>
                <div class="ch-group-menu-item ch-gm-add" (click)="openAddGroupModal(); groupMenuOpen = false">
                  {{ hub.t('addGroup') }}
                </div>
              </div>
            </div>

            <button class="ch-square-icon-btn" (click)="hub.openSettings()" [title]="hub.t('settingsTip')">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="3"></circle>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
              </svg>
            </button>
          </div>

          <div class="ch-divider"></div>

          <div class="ch-commands" (wheel)="onHorizontalWheel($event)">
            <button
              *ngFor="let cmd of hub.activeGroup.commands; let i = index"
              class="ch-cmd-tile"
              [class.dragging]="dragCmdIndex === i"
              [class.drop-before]="dragOverCmdIndex === i && dragCmdIndex !== null && dragCmdIndex > i"
              [class.drop-after]="dragOverCmdIndex === i && dragCmdIndex !== null && dragCmdIndex < i"
              [ngStyle]="tileStyle(cmd.color)"
              draggable="true"
              (dragstart)="onCmdDragStart($event, i, cmd)"
              (dragover)="onCmdDragOver($event, i)"
              (dragleave)="onCmdDragLeave(i)"
              (drop)="onCmdDrop($event, i)"
              (dragend)="onCmdDragEnd()"
              (click)="onCmdClick($event, cmd)"
              (contextmenu)="onCmdContextMenu($event, cmd)"
              [title]="buildTooltip(cmd)"
            >
              <span class="ch-warn-badge" *ngIf="cmd.confirm">!</span>
              <span class="ch-cmd-label">{{ cmd.name }}</span>
              <span class="ch-var-badge" *ngIf="hasVars(cmd.command)">{{ '{}' }}</span>
            </button>

            <button class="ch-add-cmd-tile" (click)="openEditCmdModal(null)">
              {{ hub.t('addCommandBtn') }}
            </button>
          </div>

          <div class="ch-right-controls">
            <button
              class="ch-square-icon-btn ch-sm-icon-btn"
              [class.active]="hub.store.showInputBar"
              (click)="hub.toggleInputBar()"
              [title]="hub.t('toggleInputBarTip')"
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2" y="4" width="20" height="16" rx="3"></rect>
                <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"></path>
              </svg>
            </button>
            <button
              class="ch-square-icon-btn ch-sm-icon-btn"
              (click)="hub.toggleCollapsed()"
              [title]="hub.t('collapseTip')"
            >
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="4 6 8 10 12 6"></polyline>
              </svg>
            </button>
          </div>
        </div>

        <div class="ch-compose-section" *ngIf="hub.store.showInputBar">
          <div
            class="ch-resize-sash"
            [class.resizing]="isResizing"
            (mousedown)="onResizeStart($event)"
            [title]="hub.t('resizeTip')"
          >
            <span class="ch-resize-grabber"></span>
          </div>

          <div class="ch-compose-row">
            <div class="ch-input-shell" [style.height.px]="hub.store.inputBarHeight">
              <textarea
                #composeInput
                class="ch-compose-textarea"
                [(ngModel)]="manualInput"
                [placeholder]="hub.t('inputPlaceholder')"
                (keydown)="onComposeKeydown($event)"
                spellcheck="false"
              ></textarea>

              <button
                type="button"
                class="ch-history-btn"
                [class.open]="historyOpen"
                (click)="toggleHistoryPopover($event)"
                [title]="hub.t('historyBtnTip')"
              >
                <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="8" y1="12.5" x2="8" y2="3.5"></line>
                  <polyline points="4 7.5 8 3.5 12 7.5"></polyline>
                </svg>
              </button>

              <div class="ch-glass-popover ch-history-popover" *ngIf="historyOpen" (click)="$event.stopPropagation()">
                <div class="ch-hist-header">
                  <span class="ch-hist-title">{{ hub.t('historyTitle') }} ({{ filteredHistory.length }})</span>
                  <input
                    type="text"
                    class="ch-hist-search"
                    [(ngModel)]="historyFilter"
                    [placeholder]="hub.t('historyFilterPlaceholder')"
                  />
                  <button
                    type="button"
                    class="ch-hist-clear"
                    *ngIf="hub.store.commandHistory.length > 0"
                    (click)="hub.clearHistory()"
                  >
                    {{ hub.t('historyClear') }}
                  </button>
                </div>
                <div class="ch-hist-list">
                  <div class="ch-hist-empty" *ngIf="filteredHistory.length === 0">
                    {{ hub.t('historyEmpty') }}
                  </div>
                  <div
                    *ngFor="let h of filteredHistory"
                    class="ch-hist-item"
                    (click)="pickHistoryItem(h, false)"
                    (dblclick)="pickHistoryItem(h, true)"
                  >
                    <code class="ch-hist-cmd">{{ h }}</code>
                    <button
                      type="button"
                      class="ch-hist-send-mini"
                      (click)="pickHistoryItem(h, true); $event.stopPropagation()"
                      [title]="hub.t('historySendNow')"
                    >
                      ↵
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="ch-compose-controls">
              <div class="ch-segmented">
                <button
                  type="button"
                  class="ch-seg-btn"
                  [class.active]="hub.store.sendTarget === 'current'"
                  (click)="hub.setSendTarget('current')"
                >
                  {{ hub.t('targetCurrent') }}
                </button>
                <button
                  type="button"
                  class="ch-seg-btn"
                  [class.active]="hub.store.sendTarget === 'current-tab'"
                  (click)="hub.setSendTarget('current-tab')"
                >
                  {{ hub.t('targetCurrentTab') }}
                </button>
              </div>
              <button
                type="button"
                class="ch-send-btn"
                (click)="sendManualInput($event.shiftKey)"
                [title]="hub.t('sendBtnTip')"
              >
                {{ hub.t('sendBtn') }}
              </button>
            </div>
          </div>
        </div>
      </ng-container>
    </div>

    <div
      #overlayPortal
      class="ch-overlay-portal"
      (keydown)="onUiKeydown($event)"
      (keyup)="onUiKeyup($event)"
      (focusin)="onUiFocusIn($event)"
      (focusout)="onUiFocusOut($event)"
    >
      <div
        class="ch-glass-popover ch-context-menu"
        *ngIf="ctxMenu.visible && ctxMenu.cmd"
        [style.left.px]="ctxMenu.x"
        [style.bottom.px]="ctxMenu.y"
        (click)="$event.stopPropagation()"
      >
        <div class="ch-ctx-item" (click)="triggerCommand(ctxMenu.cmd!, 'current'); closeCtxMenu()">{{ hub.t('ctxSendCurrent') }}</div>
        <div class="ch-ctx-item" (click)="triggerCommand(ctxMenu.cmd!, 'current-tab'); closeCtxMenu()">{{ hub.t('ctxSendCurrentTab') }}</div>
        <div class="ch-ctx-item" (click)="triggerCommand(ctxMenu.cmd!, 'all'); closeCtxMenu()">{{ hub.t('ctxSendAll') }}</div>
        <div class="ch-glass-sep"></div>
        <div class="ch-ctx-item" (click)="openEditCmdModal(ctxMenu.cmd!); closeCtxMenu()">{{ hub.t('ctxEdit') }}</div>
        <div class="ch-ctx-item" (click)="hub.duplicateCommand(hub.activeGroup.id, ctxMenu.cmd!.id); closeCtxMenu()">{{ hub.t('ctxDuplicate') }}</div>
        <div class="ch-glass-sep"></div>
        <div class="ch-ctx-item danger" (click)="hub.deleteCommand(hub.activeGroup.id, ctxMenu.cmd!.id); closeCtxMenu()">{{ hub.t('ctxDelete') }}</div>
      </div>

      <div
        class="ch-modal-backdrop"
        *ngIf="varModal.visible"
        (mousedown)="onBackdropMouseDown($event)"
        (click)="onBackdropClick($event, 'var')"
      >
        <div
          class="ch-modal"
          [class.dragging]="isDraggingModal"
          [style.transform]="modalTransform"
          (click)="$event.stopPropagation()"
        >
          <div class="ch-modal-title" (mousedown)="onModalDragStart($event)">
            <span>{{ hub.t('varModalTitle') }}: {{ varModal.cmd?.name }}</span>
            <span class="ch-badge-broadcast" *ngIf="varModal.target !== 'current'">
              {{ varModal.target === 'all' ? 'ALL' : hub.t('targetCurrentTab') }}
            </span>
          </div>
          <div class="ch-modal-body">
            <div class="ch-field" *ngFor="let v of varModal.vars; let idx = index">
              <label>{{ v.name }}</label>
              <input
                type="text"
                [(ngModel)]="varModal.values[v.name]"
                [placeholder]="v.defaultValue || hub.t('inputPrefix') + ' ' + v.name"
                (keydown.enter)="submitVarModal()"
                [attr.autofocus]="idx === 0 ? true : null"
              />
            </div>
            <div class="ch-preview-box">
              <div class="ch-preview-label">{{ hub.t('willSend') }}</div>
              <code>{{ getVarPreview() }}</code>
            </div>
          </div>
          <div class="ch-modal-footer">
            <button class="ch-btn-secondary" (click)="closeModal('var')">{{ hub.t('cancel') }}</button>
            <button class="ch-btn-primary" (click)="submitVarModal()">{{ hub.t('sendEnter') }}</button>
          </div>
        </div>
      </div>

      <div
        class="ch-modal-backdrop"
        *ngIf="confirmModal.visible"
        (mousedown)="onBackdropMouseDown($event)"
        (click)="onBackdropClick($event, 'confirm')"
      >
        <div
          class="ch-modal"
          [class.dragging]="isDraggingModal"
          [style.transform]="modalTransform"
          (click)="$event.stopPropagation()"
        >
          <div class="ch-modal-title ch-danger-title" (mousedown)="onModalDragStart($event)">
            <span>{{ hub.t('confirmTitle') }}</span>
            <span *ngIf="confirmModal.target !== 'current'" class="ch-confirm-sub">
              {{ confirmModal.target === 'all'
                ? hub.t('confirmTargetAll', { count: confirmModal.targetCount })
                : hub.t('confirmTargetTab', { count: confirmModal.targetCount }) }}
            </span>
          </div>
          <div class="ch-modal-body">
            <p class="ch-confirm-name" *ngIf="confirmModal.label">{{ confirmModal.label }}</p>
            <div class="ch-preview-box">
              <code>{{ confirmModal.renderedCommand }}</code>
            </div>
          </div>
          <div class="ch-modal-footer">
            <button class="ch-btn-secondary" (click)="closeModal('confirm')">{{ hub.t('cancel') }}</button>
            <button class="ch-btn-danger" (click)="confirmAndExecute()">{{ hub.t('confirmSend') }}</button>
          </div>
        </div>
      </div>

      <div
        class="ch-modal-backdrop"
        *ngIf="editModal.visible"
        (mousedown)="onBackdropMouseDown($event)"
        (click)="onBackdropClick($event, 'edit')"
      >
        <div
          class="ch-modal ch-modal-wide"
          [class.dragging]="isDraggingModal"
          [style.transform]="modalTransform"
          (click)="$event.stopPropagation()"
        >
          <div class="ch-modal-title" (mousedown)="onModalDragStart($event)">
            <span>{{ editModal.form.id ? hub.t('editCmdTitle') : hub.t('addCmdTitle') }}</span>
          </div>
          <div class="ch-modal-body">
            <div class="ch-row">
              <div class="ch-field flex-1">
                <label>{{ hub.t('fieldBtnName') }}</label>
                <input type="text" [(ngModel)]="editModal.form.name" [placeholder]="hub.t('fieldBtnNamePh')" />
              </div>
              <div class="ch-field" style="width: 150px">
                <label>{{ hub.t('fieldGroup') }}</label>
                <select [(ngModel)]="editModal.groupId">
                  <option *ngFor="let g of hub.store.groups" [value]="g.id">{{ g.name }}</option>
                </select>
              </div>
            </div>

            <div class="ch-field">
              <label>{{ hub.t('fieldCommand') }}</label>
              <textarea rows="4" [(ngModel)]="editModal.form.command" [placeholder]="hub.t('fieldCommandPh')"></textarea>
            </div>

            <div class="ch-row ch-options-row">
              <label class="ch-check">
                <input type="checkbox" [(ngModel)]="editModal.form.appendNewline" />
                {{ hub.t('fieldAutoEnter') }}
              </label>
              <label class="ch-check">
                <input type="checkbox" [(ngModel)]="editModal.form.confirm" />
                {{ hub.t('fieldConfirm') }}
              </label>
              <div class="ch-inline-field">
                <span>{{ hub.t('fieldLineDelay') }}</span>
                <input type="number" min="0" step="50" [(ngModel)]="editModal.form.lineDelayMs" style="width: 72px" />
              </div>
            </div>

            <div class="ch-field">
              <label>{{ hub.t('fieldColor') }}</label>
              <div class="ch-colors">
                <button
                  *ngFor="let c of colorPresets"
                  type="button"
                  class="ch-color-tile-choice"
                  [class.selected]="editModal.form.color === c.value"
                  [style.background]="c.bg"
                  [style.borderColor]="c.border"
                  [style.color]="c.text"
                  [style.boxShadow]="c.glow"
                  (click)="editModal.form.color = c.value"
                >
                  {{ hub.t(c.labelKey) }}
                </button>
              </div>
            </div>
          </div>
          <div class="ch-modal-footer">
            <button class="ch-btn-secondary" (click)="closeModal('edit')">{{ hub.t('cancel') }}</button>
            <button class="ch-btn-primary" (click)="saveEditCmdModal()">{{ hub.t('save') }}</button>
          </div>
        </div>
      </div>

      <div
        class="ch-modal-backdrop"
        *ngIf="groupModal.visible"
        (mousedown)="onBackdropMouseDown($event)"
        (click)="onBackdropClick($event, 'group')"
      >
        <div
          class="ch-modal"
          [class.dragging]="isDraggingModal"
          [style.transform]="modalTransform"
          (click)="$event.stopPropagation()"
        >
          <div class="ch-modal-title" (mousedown)="onModalDragStart($event)">
            <span>{{ hub.t('addGroupTitle') }}</span>
          </div>
          <div class="ch-modal-body">
            <div class="ch-field">
              <label>{{ hub.t('fieldGroupName') }}</label>
              <input type="text" [(ngModel)]="groupModal.name" [placeholder]="hub.t('fieldGroupNamePh')" (keydown.enter)="saveGroupModal()" />
            </div>
            <div class="ch-field">
              <label>{{ hub.t('fieldMatchPattern') }}</label>
              <input type="text" [(ngModel)]="groupModal.matchPattern" [placeholder]="hub.t('fieldMatchPatternPh')" (keydown.enter)="saveGroupModal()" />
            </div>
          </div>
          <div class="ch-modal-footer">
            <button class="ch-btn-secondary" (click)="closeModal('group')">{{ hub.t('cancel') }}</button>
            <button class="ch-btn-primary" (click)="saveGroupModal()">{{ hub.t('create') }}</button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .ch-wrapper {
      --ch-blue: #345c88;
      --ch-blue-hover: #3e6a9b;
      --ch-blue-border: #4672a3;
      --ch-blue-border-hover: #5382b5;
      --ch-blue-seg: #2e5178;
      --ch-blue-text: #eef4fb;
      --ch-blue-soft-fg: #7eaee0;
      --ch-blue-soft-bg: rgba(74, 120, 171, 0.16);
      --ch-blue-soft-border: rgba(96, 145, 200, 0.45);
      --ch-blue-focus: #4d7bb0;
      --ch-blue-ring: rgba(77, 123, 176, 0.24);
      position: relative;
      background: var(--theme-bg-more, #181b21);
      color: var(--theme-fg, #e6edf3);
      border-top: 1px solid var(--bs-border-color, #2a303c);
      font-size: 12px;
      user-select: none;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    .ch-collapsed-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 12px;
      height: 26px;
      cursor: pointer;
      color: #9aa4b2;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .ch-collapsed-bar:hover {
      background: #212630;
      color: #f0f4f8;
    }
    .ch-brand { font-weight: 600; font-size: 11px; letter-spacing: 0.02em; }
    .ch-collapsed-meta { font-size: 11px; opacity: 0.8; }
    .ch-expand-hint { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; }

    .ch-dock-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      min-height: 42px;
    }
    .ch-compact .ch-dock-bar {
      padding: 4px 8px;
      min-height: 34px;
    }

    .ch-left-controls {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .ch-group-dropdown-wrap { position: relative; }

    .ch-group-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 0 11px;
      height: 29px;
      border-radius: 7px;
      border: 1px solid var(--ch-blue-border);
      background: var(--ch-blue);
      color: var(--ch-blue-text);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
      white-space: nowrap;
    }
    .ch-compact .ch-group-btn { height: 25px; padding: 0 9px; border-radius: 6px; font-size: 11.5px; }
    .ch-group-btn:hover { background: var(--ch-blue-hover); border-color: var(--ch-blue-border-hover); }
    .ch-group-btn:active { transform: scale(0.97); }
    .ch-group-btn.drag-hover { outline: 2px solid var(--ch-blue-soft-fg); outline-offset: 1px; }
    .ch-chevron-svg { opacity: 0.88; }

    .ch-square-icon-btn {
      width: 29px;
      height: 29px;
      border-radius: 7px;
      border: 1px solid #2e3442;
      background: #222731;
      color: #a8b3c2;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .ch-compact .ch-square-icon-btn { width: 25px; height: 25px; border-radius: 6px; }
    .ch-sm-icon-btn { width: 27px; height: 27px; }
    .ch-compact .ch-sm-icon-btn { width: 24px; height: 24px; }
    .ch-square-icon-btn:hover {
      background: #2b313f;
      border-color: #3c4456;
      color: #ffffff;
    }
    .ch-square-icon-btn:active { transform: scale(0.96); }
    .ch-square-icon-btn.active {
      border-color: var(--ch-blue-soft-border);
      background: var(--ch-blue-soft-bg);
      color: var(--ch-blue-soft-fg);
    }

    .ch-divider {
      width: 1px;
      height: 18px;
      background: #2d3340;
      flex-shrink: 0;
    }

    .ch-commands {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1 1 auto;
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: none;
      padding: 1px 0;
    }
    .ch-commands::-webkit-scrollbar { display: none; }

    .ch-cmd-tile {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 29px;
      padding: 0 11px;
      border-radius: 7px;
      border: 1px solid #343b49;
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
      transition: filter 0.12s ease, transform 0.1s ease, border-color 0.12s ease;
    }
    .ch-compact .ch-cmd-tile { height: 25px; padding: 0 9px; border-radius: 6px; font-size: 11.5px; }
    .ch-cmd-tile:hover { filter: brightness(1.12); }
    .ch-cmd-tile:active { transform: scale(0.97); }
    .ch-cmd-tile.dragging { opacity: 0.35; }
    .ch-cmd-tile.drop-before { box-shadow: -2.5px 0 0 0 var(--ch-blue-focus) !important; }
    .ch-cmd-tile.drop-after { box-shadow: 2.5px 0 0 0 var(--ch-blue-focus) !important; }

    .ch-add-cmd-tile {
      display: inline-flex;
      align-items: center;
      height: 29px;
      padding: 0 11px;
      border-radius: 7px;
      border: 1px dashed var(--ch-blue-soft-border);
      background: transparent;
      color: var(--ch-blue-soft-fg);
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
      flex-shrink: 0;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .ch-compact .ch-add-cmd-tile { height: 25px; padding: 0 9px; border-radius: 6px; font-size: 11.5px; }
    .ch-add-cmd-tile:hover { background: var(--ch-blue-soft-bg); border-color: var(--ch-blue-soft-fg); color: #a3c8ee; }
    .ch-add-cmd-tile:active { transform: scale(0.97); }

    .ch-warn-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 14px;
      height: 14px;
      border-radius: 4px;
      background: #ef4444;
      color: #fff;
      font-size: 9.5px;
      font-weight: 700;
    }
    .ch-var-badge { font-size: 10px; opacity: 0.72; font-family: ui-monospace, SFMono-Regular, monospace; }

    .ch-right-controls { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }

    .ch-glass-popover {
      background: var(--theme-bg-more, #1c2028);
      color: var(--theme-fg, #e6edf3);
      border: 1px solid #323948;
      border-radius: 10px;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.48);
    }
    .ch-glass-sep { height: 1px; background: #2c3340; margin: 4px 6px; }

    .ch-group-menu {
      position: absolute;
      left: 0;
      bottom: calc(100% + 6px);
      min-width: 184px;
      max-height: 270px;
      overflow-y: auto;
      padding: 4px;
      z-index: 9998;
    }
    .ch-group-menu-hint { font-size: 10.5px; color: var(--ch-blue-soft-fg); padding: 4px 9px 6px; }
    .ch-group-menu-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 10px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12.5px;
      transition: background 0.12s ease;
    }
    .ch-group-menu-item:hover { background: #272d39; }
    .ch-group-menu-item.active { background: var(--ch-blue-soft-bg); color: var(--ch-blue-soft-fg); font-weight: 600; }
    .ch-group-menu-item.drag-target { outline: 1.5px solid var(--ch-blue-focus); background: rgba(74, 120, 171, 0.24); }
    .ch-gm-count { font-size: 11px; color: #8b95a5; }
    .ch-gm-add { color: var(--ch-blue-soft-fg); font-weight: 500; }

    .ch-compose-section {
      position: relative;
      background: var(--theme-bg-more-2, #13161b);
      border-top: 1px solid #252b36;
      padding: 7px 10px 8px;
    }

    .ch-resize-sash {
      position: absolute;
      top: -4px;
      left: 0;
      right: 0;
      height: 8px;
      cursor: ns-resize;
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .ch-resize-grabber {
      width: 34px;
      height: 3px;
      border-radius: 2px;
      background: #313847;
      transition: background 0.14s ease, width 0.14s ease;
    }
    .ch-resize-sash:hover .ch-resize-grabber,
    .ch-resize-sash.resizing .ch-resize-grabber {
      width: 54px;
      background: var(--ch-blue-focus);
    }

    .ch-compose-row { display: flex; align-items: stretch; gap: 8px; min-height: 42px; }
    .ch-input-shell { position: relative; flex: 1 1 auto; min-width: 0; min-height: 42px; display: flex; align-items: stretch; }

    .ch-compose-textarea {
      width: 100%;
      height: 100%;
      min-height: 42px;
      max-height: 280px;
      resize: none;
      background: #0d1015;
      color: #f0f4f8;
      border: 1px solid #2d3442;
      border-radius: 8px;
      padding: 10px 40px 10px 12px;
      font-size: 13px;
      line-height: 19px;
      overflow-y: auto;
      outline: none;
      font-family: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      user-select: text;
      box-sizing: border-box;
      transition: border-color 0.14s ease, box-shadow 0.14s ease;
    }
    .ch-compose-textarea::-webkit-scrollbar { width: 5px; }
    .ch-compose-textarea::-webkit-scrollbar-track { background: transparent; }
    .ch-compose-textarea::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.24); border-radius: 3px; }
    .ch-compose-textarea::placeholder { color: #636d7e; }
    .ch-compose-textarea:focus {
      border-color: var(--ch-blue-focus);
      box-shadow: 0 0 0 2px var(--ch-blue-ring);
    }

    .ch-history-btn {
      position: absolute;
      right: 7px;
      top: 50%;
      transform: translateY(-50%);
      width: 26px;
      height: 26px;
      border-radius: 6px;
      border: 1px solid #2c3340;
      background: #1a1f28;
      color: #9aa4b2;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }
    .ch-history-btn:hover,
    .ch-history-btn.open {
      background: var(--ch-blue-soft-bg);
      border-color: var(--ch-blue-soft-border);
      color: var(--ch-blue-soft-fg);
    }

    .ch-history-popover {
      position: absolute;
      left: 0;
      right: 0;
      bottom: calc(100% + 6px);
      max-height: 250px;
      display: flex;
      flex-direction: column;
      z-index: 9998;
      overflow: hidden;
    }
    .ch-hist-header {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
      border-bottom: 1px solid #2b313f;
      background: #171a21;
    }
    .ch-hist-title { font-size: 11.5px; font-weight: 600; white-space: nowrap; color: #c9d1d9; }
    .ch-hist-search {
      flex: 1;
      background: #0d1015;
      border: 1px solid #2f3644;
      border-radius: 6px;
      color: #f0f4f8;
      padding: 4px 9px;
      font-size: 11.5px;
      outline: none;
      user-select: text;
    }
    .ch-hist-search:focus { border-color: var(--ch-blue-focus); }
    .ch-hist-clear { border: none; background: transparent; color: #f87171; font-size: 11.5px; font-weight: 500; cursor: pointer; }
    .ch-hist-list { overflow-y: auto; max-height: 200px; padding: 4px; }
    .ch-hist-empty { padding: 16px; text-align: center; font-size: 12px; color: #7a8596; }
    .ch-hist-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 9px;
      border-radius: 6px;
      cursor: pointer;
      transition: background 0.12s ease;
    }
    .ch-hist-item:hover { background: #262c38; }
    .ch-hist-cmd {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: #e6edf3;
      font-size: 12px;
      font-family: "SF Mono", ui-monospace, monospace;
      user-select: text;
    }
    .ch-hist-send-mini {
      border: 1px solid var(--ch-blue-soft-border);
      background: var(--ch-blue-soft-bg);
      color: var(--ch-blue-soft-fg);
      border-radius: 5px;
      padding: 1px 7px;
      font-size: 11px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .ch-hist-send-mini:hover { background: var(--ch-blue); color: var(--ch-blue-text); }

    .ch-compose-controls { display: flex; align-items: stretch; gap: 8px; flex-shrink: 0; }

    .ch-segmented {
      display: inline-flex;
      align-items: stretch;
      min-height: 42px;
      box-sizing: border-box;
      padding: 3px;
      border-radius: 8px;
      background: #0d1015;
      border: 1px solid #2b313f;
      gap: 2px;
    }
    .ch-seg-btn {
      padding: 0 11px;
      border-radius: 6px;
      border: none;
      background: transparent;
      color: #8c96a6;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .ch-seg-btn:hover { color: #e6edf3; }
    .ch-seg-btn.active {
      background: var(--ch-blue-seg);
      color: var(--ch-blue-text);
      font-weight: 600;
    }

    .ch-send-btn {
      padding: 0 16px;
      min-height: 42px;
      box-sizing: border-box;
      border-radius: 8px;
      border: 1px solid var(--ch-blue-border);
      background: var(--ch-blue);
      color: var(--ch-blue-text);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
    }
    .ch-send-btn:hover { background: var(--ch-blue-hover); border-color: var(--ch-blue-border-hover); }
    .ch-send-btn:active { transform: scale(0.97); }

    .ch-overlay-portal {
      --ch-blue: #345c88;
      --ch-blue-hover: #3e6a9b;
      --ch-blue-border: #4672a3;
      --ch-blue-border-hover: #5382b5;
      --ch-blue-text: #eef4fb;
      --ch-blue-soft-fg: #7eaee0;
      --ch-blue-soft-bg: rgba(74, 120, 171, 0.16);
      --ch-blue-soft-border: rgba(96, 145, 200, 0.45);
      --ch-blue-focus: #4d7bb0;
      --ch-blue-ring: rgba(77, 123, 176, 0.24);
      color: #e6edf3;
      font-size: 12px;
      user-select: none;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    .ch-context-menu { position: fixed; min-width: 185px; padding: 4px; z-index: 9999; }
    .ch-ctx-item { padding: 7px 10px; border-radius: 6px; cursor: pointer; font-size: 12.5px; transition: background 0.12s ease; }
    .ch-ctx-item:hover { background: #272d39; }
    .ch-ctx-item.danger { color: #f87171; }

    .ch-modal-backdrop {
      position: fixed;
      inset: 0;
      padding: 16px;
      box-sizing: border-box;
      background: rgba(0, 0, 0, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 10000;
    }
    .ch-modal {
      width: 420px;
      max-width: calc(100vw - 32px);
      max-height: calc(100vh - 32px);
      display: flex;
      flex-direction: column;
      background: var(--theme-bg-more, #1b1f27);
      color: var(--theme-fg, #e6edf3);
      border: 1px solid #323948;
      border-radius: 12px;
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.55);
      overflow: hidden;
    }
    .ch-modal.dragging {
      border-color: #465066;
      box-shadow: 0 24px 56px rgba(0, 0, 0, 0.65);
    }
    .ch-modal-wide { width: 500px; }
    .ch-modal-title {
      padding: 13px 18px;
      font-weight: 600;
      font-size: 14px;
      background: #171a21;
      border-bottom: 1px solid #2b313f;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-shrink: 0;
      cursor: grab;
      user-select: none;
    }
    .ch-modal.dragging .ch-modal-title {
      cursor: grabbing;
    }
    .ch-danger-title { color: #f87171; }
    .ch-confirm-sub { font-size: 11.5px; font-weight: 500; color: #9aa4b2; }
    .ch-badge-broadcast {
      background: var(--ch-blue-soft-bg);
      border: 1px solid var(--ch-blue-soft-border);
      color: var(--ch-blue-soft-fg);
      font-size: 10.5px;
      padding: 2px 7px;
      border-radius: 5px;
    }
    .ch-modal-body {
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 13px;
      overflow-y: auto;
      min-height: 0;
      flex: 1 1 auto;
    }
    .ch-modal-footer {
      padding: 11px 18px;
      border-top: 1px solid #2b313f;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      background: #171a21;
      flex-shrink: 0;
    }

    .ch-row { display: flex; gap: 10px; align-items: center; }
    .flex-1 { flex: 1; }
    .ch-field { display: flex; flex-direction: column; gap: 5px; }
    .ch-field label { font-size: 11.5px; color: #9aa4b2; font-weight: 500; }
    .ch-field input,
    .ch-field textarea,
    .ch-field select {
      background: #101319;
      border: 1px solid #2f3644;
      color: #f0f4f8;
      border-radius: 7px;
      padding: 7px 10px;
      font-size: 12.5px;
      outline: none;
      font-family: inherit;
      user-select: text;
      color-scheme: dark;
    }
    .ch-field textarea { font-family: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; resize: vertical; line-height: 1.45; }
    .ch-field input:focus,
    .ch-field textarea:focus,
    .ch-field select:focus {
      border-color: var(--ch-blue-focus);
      box-shadow: 0 0 0 2px var(--ch-blue-ring);
    }

    .ch-options-row { justify-content: space-between; flex-wrap: wrap; gap: 10px; }
    .ch-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: #d0d7e2; cursor: pointer; }
    .ch-inline-field { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #9aa4b2; }
    .ch-inline-field input {
      background: #101319;
      border: 1px solid #2f3644;
      color: #f0f4f8;
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 12px;
      outline: none;
    }
    .ch-inline-field input:focus { border-color: var(--ch-blue-focus); }

    .ch-colors { display: flex; gap: 7px; flex-wrap: wrap; }
    .ch-color-tile-choice {
      padding: 5px 12px;
      border-radius: 7px;
      border: 1px solid transparent;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: transform 0.1s ease, filter 0.12s ease;
    }
    .ch-color-tile-choice:hover { filter: brightness(1.1); }
    .ch-color-tile-choice:active { transform: scale(0.96); }
    .ch-color-tile-choice.selected { outline: 2px solid #ffffff; outline-offset: 1px; }

    .ch-preview-box {
      background: #0d1015;
      border: 1px solid #2b313f;
      border-radius: 8px;
      padding: 9px 11px;
      max-height: 120px;
      overflow: auto;
    }
    .ch-preview-label { font-size: 11px; color: #8b95a5; margin-bottom: 4px; }
    .ch-preview-box code {
      white-space: pre-wrap;
      word-break: break-all;
      font-size: 12px;
      color: var(--ch-blue-soft-fg);
      font-family: "SF Mono", ui-monospace, monospace;
      user-select: text;
    }
    .ch-confirm-name { margin: 0; font-weight: 600; }

    .ch-btn-primary, .ch-btn-secondary, .ch-btn-danger {
      border: 1px solid transparent;
      border-radius: 7px;
      padding: 6px 15px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.12s ease, border-color 0.12s ease, transform 0.1s ease;
    }
    .ch-btn-primary:active, .ch-btn-secondary:active, .ch-btn-danger:active { transform: scale(0.97); }
    .ch-btn-primary {
      background: var(--ch-blue);
      border-color: var(--ch-blue-border);
      color: var(--ch-blue-text);
    }
    .ch-btn-primary:hover { background: var(--ch-blue-hover); border-color: var(--ch-blue-border-hover); }
    .ch-btn-secondary {
      background: #252b36;
      border-color: #363e4d;
      color: #d8dee9;
    }
    .ch-btn-secondary:hover { background: #2f3644; color: #ffffff; }
    .ch-btn-danger {
      background: #ef4444;
      border-color: #ef4444;
      color: #fff;
    }
    .ch-btn-danger:hover { background: #dc2626; border-color: #dc2626; }
  `],
})
export class CommandBarComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('composeInput') composeInputRef?: ElementRef<HTMLTextAreaElement>
  @ViewChild('overlayPortal') overlayPortalRef?: ElementRef<HTMLDivElement>
  private overlayPortalEl: HTMLDivElement | null = null

  colorPresets = COLOR_PRESETS

  groupMenuOpen = false
  dragOverGroupSelector = false
  private groupHoverTimer: any = null

  dragCmdIndex: number | null = null
  dragCmdId: string | null = null
  dragOverCmdIndex: number | null = null
  dragOverGroupId: string | null = null

  manualInput = ''
  historyIndex = -1
  historyDraft = ''
  historyOpen = false
  historyFilter = ''

  isResizing = false
  private resizeStartY = 0
  private resizeStartHeight = 42
  private boundResizeMove = (ev: MouseEvent) => this.onResizeMove(ev)
  private boundResizeUp = () => this.onResizeEnd()

  isDraggingModal = false
  modalOffset = { x: 0, y: 0 }
  private modalDragStartMouseX = 0
  private modalDragStartMouseY = 0
  private modalDragOriginOffsetX = 0
  private modalDragOriginOffsetY = 0
  private modalDragBaseLeft = 0
  private modalDragBaseTop = 0
  private modalDragWidth = 0
  private modalDragHeight = 0
  private backdropMouseDown = false
  private boundModalDragMove = (ev: MouseEvent) => this.onModalDragMove(ev)
  private boundModalDragUp = () => this.onModalDragEnd()

  ctxMenu: ContextMenuState = { visible: false, x: 0, y: 0, cmd: null }

  varModal = {
    visible: false,
    cmd: null as CommandItem | null,
    target: 'current' as SendTarget,
    vars: [] as VariableDef[],
    values: {} as Record<string, string>,
  }

  confirmModal = {
    visible: false,
    label: '',
    renderedCommand: '',
    appendNewline: true,
    lineDelayMs: undefined as number | undefined,
    target: 'current' as SendTarget,
    targetCount: 1,
    recordHistory: false,
    keepFocus: false,
    clearManualInput: false,
    parseEscapes: true,
  }

  editModal = {
    visible: false,
    groupId: '',
    form: {
      id: '',
      name: '',
      command: '',
      appendNewline: true,
      confirm: false,
      color: '',
      lineDelayMs: 120 as number | undefined,
      description: undefined as string | undefined,
    },
  }

  groupModal = {
    visible: false,
    name: '',
    matchPattern: '',
  }

  private sub = new Subscription()
  private boundWindowKeydownCapture = (ev: KeyboardEvent) => this.onWindowKeydownCapture(ev)
  private boundWindowKeyupCapture = (ev: KeyboardEvent) => this.onWindowKeyupCapture(ev)

  constructor(
    public hub: CommandHubService,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.sub.add(
      this.hub.stateChanged$.subscribe(() => {
        this.cdr.detectChanges()
      }),
    )
  }

  ngAfterViewInit(): void {
    const el = this.overlayPortalRef?.nativeElement
    if (el && el.parentElement !== document.body) {
      document.body.appendChild(el)
      this.overlayPortalEl = el
    }
    window.addEventListener('keydown', this.boundWindowKeydownCapture, true)
    window.addEventListener('keyup', this.boundWindowKeyupCapture, true)
  }

  ngOnDestroy(): void {
    this.hub.resumeHotkeys()
    window.removeEventListener('keydown', this.boundWindowKeydownCapture, true)
    window.removeEventListener('keyup', this.boundWindowKeyupCapture, true)
    this.sub.unsubscribe()
    clearTimeout(this.groupHoverTimer)
    document.removeEventListener('mousemove', this.boundResizeMove)
    document.removeEventListener('mouseup', this.boundResizeUp)
    document.removeEventListener('mousemove', this.boundModalDragMove)
    document.removeEventListener('mouseup', this.boundModalDragUp)
    if (this.overlayPortalEl && this.overlayPortalEl.parentElement) {
      this.overlayPortalEl.parentElement.removeChild(this.overlayPortalEl)
    }
    this.overlayPortalEl = null
  }

  @HostListener('window:focus')
  onWindowFocus(): void {
    this.hub.syncHotkeySuspension()
  }

  private isCopyShortcut(ev: KeyboardEvent): boolean {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey) return false
    return ev.key.toLowerCase() === 'c' || ev.code === 'KeyC'
  }

  private isEditShortcut(ev: KeyboardEvent): boolean {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return false
    const key = ev.key.toLowerCase()
    const code = ev.code
    return (
      key === 'c' || code === 'KeyC' ||
      key === 'x' || code === 'KeyX' ||
      key === 'v' || code === 'KeyV' ||
      key === 'a' || code === 'KeyA' ||
      key === 'z' || code === 'KeyZ' ||
      key === 'y' || code === 'KeyY'
    )
  }

  private isSelectionInsideCommandHub(): boolean {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.toString()) return false
    return (
      this.hub.isElementInsideCommandHub(sel.anchorNode) &&
      this.hub.isElementInsideCommandHub(sel.focusNode)
    )
  }

  onUiFocusIn(ev: FocusEvent): void {
    if (this.hub.isEditableTarget(ev.target)) {
      this.hub.suspendHotkeys()
    }
  }

  onUiFocusOut(ev: FocusEvent): void {
    const next = ev.relatedTarget as Node | null
    if (next && this.hub.isEditableTarget(next) && this.hub.isElementInsideCommandHub(next)) {
      return
    }
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
  }

  onUiKeydown(ev: KeyboardEvent): void {
    if (this.isCopyShortcut(ev) || (this.hub.isEditableTarget(ev.target) && this.isEditShortcut(ev))) {
      ev.stopPropagation()
      this.hub.clearHotkeysBuffer()
    }
  }

  onUiKeyup(ev: KeyboardEvent): void {
    if (this.isCopyShortcut(ev) || (this.hub.isEditableTarget(ev.target) && this.isEditShortcut(ev))) {
      ev.stopPropagation()
      this.hub.clearHotkeysBuffer()
    }
  }

  private onWindowKeydownCapture(ev: KeyboardEvent): void {
    if (!this.isCopyShortcut(ev)) return

    const activeEditableInHub =
      (this.hub.isEditableTarget(ev.target) && this.hub.isElementInsideCommandHub(ev.target as Node)) ||
      (this.hub.isEditableTarget(document.activeElement) && this.hub.isElementInsideCommandHub(document.activeElement))

    if (activeEditableInHub) {
      // Ensure Tabby hotkeys stay suspended and never intercept native copy in inputs/textareas
      this.hub.suspendHotkeys()
      this.hub.clearHotkeysBuffer()
      ev.stopPropagation()
      return
    }

    // Handle Ctrl+C when user selects read-only text inside Command Hub (e.g. history/preview) while terminal keeps focus
    if (this.isSelectionInsideCommandHub()) {
      const text = window.getSelection()?.toString() || ''
      if (!text) return
      ev.preventDefault()
      ev.stopPropagation()
      ev.stopImmediatePropagation()
      this.hub.clearHotkeysBuffer()
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(() => {
          try {
            document.execCommand('copy')
          } catch {
            // ignore
          }
        })
      } else {
        try {
          document.execCommand('copy')
        } catch {
          // ignore
        }
      }
    }
  }

  private onWindowKeyupCapture(ev: KeyboardEvent): void {
    if (!this.isCopyShortcut(ev)) return
    const inHub =
      this.hub.isElementInsideCommandHub(ev.target as Node) ||
      this.hub.isElementInsideCommandHub(document.activeElement) ||
      this.isSelectionInsideCommandHub()
    if (inHub) {
      ev.stopPropagation()
      this.hub.clearHotkeysBuffer()
    }
  }

  closeModal(modal: 'var' | 'confirm' | 'edit' | 'group'): void {
    if (modal === 'var') this.varModal.visible = false
    else if (modal === 'confirm') this.confirmModal.visible = false
    else if (modal === 'edit') this.editModal.visible = false
    else if (modal === 'group') this.groupModal.visible = false
    this.resetModalPosition()
    this.cdr.detectChanges()
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
  }

  get modalTransform(): string {
    if (this.modalOffset.x === 0 && this.modalOffset.y === 0) return ''
    return `translate3d(${this.modalOffset.x}px, ${this.modalOffset.y}px, 0)`
  }

  private resetModalPosition(): void {
    this.onModalDragEnd()
    this.modalOffset = { x: 0, y: 0 }
  }

  onBackdropMouseDown(ev: MouseEvent): void {
    this.backdropMouseDown = ev.target === ev.currentTarget
  }

  onBackdropClick(ev: MouseEvent, modal: 'var' | 'confirm' | 'edit' | 'group'): void {
    const shouldClose = this.backdropMouseDown && ev.target === ev.currentTarget
    this.backdropMouseDown = false
    if (!shouldClose) return
    this.closeModal(modal)
  }

  onModalDragStart(ev: MouseEvent): void {
    if (ev.button !== 0) return
    const target = ev.target as HTMLElement | null
    if (target && target.closest('button, input, select, textarea, a')) return
    const titleEl = ev.currentTarget as HTMLElement | null
    const modalEl = titleEl?.closest('.ch-modal') as HTMLElement | null
    if (!modalEl) return

    ev.preventDefault()
    const rect = modalEl.getBoundingClientRect()
    this.isDraggingModal = true
    this.modalDragStartMouseX = ev.clientX
    this.modalDragStartMouseY = ev.clientY
    this.modalDragOriginOffsetX = this.modalOffset.x
    this.modalDragOriginOffsetY = this.modalOffset.y
    this.modalDragBaseLeft = rect.left - this.modalOffset.x
    this.modalDragBaseTop = rect.top - this.modalOffset.y
    this.modalDragWidth = rect.width
    this.modalDragHeight = rect.height

    document.addEventListener('mousemove', this.boundModalDragMove)
    document.addEventListener('mouseup', this.boundModalDragUp)
  }

  private onModalDragMove(ev: MouseEvent): void {
    if (!this.isDraggingModal) return
    const rawX = this.modalDragOriginOffsetX + (ev.clientX - this.modalDragStartMouseX)
    const rawY = this.modalDragOriginOffsetY + (ev.clientY - this.modalDragStartMouseY)

    const margin = 8
    const minLeft = margin
    const maxLeft = Math.max(margin, window.innerWidth - this.modalDragWidth - margin)
    const clampedLeft = Math.max(minLeft, Math.min(maxLeft, this.modalDragBaseLeft + rawX))

    const minTop = margin
    const maxTop = Math.max(margin, window.innerHeight - Math.min(this.modalDragHeight, 64) - margin)
    const clampedTop = Math.max(minTop, Math.min(maxTop, this.modalDragBaseTop + rawY))

    this.modalOffset = {
      x: Math.round(clampedLeft - this.modalDragBaseLeft),
      y: Math.round(clampedTop - this.modalDragBaseTop),
    }
    this.cdr.detectChanges()
  }

  private onModalDragEnd(): void {
    if (!this.isDraggingModal) return
    this.isDraggingModal = false
    document.removeEventListener('mousemove', this.boundModalDragMove)
    document.removeEventListener('mouseup', this.boundModalDragUp)
    this.cdr.detectChanges()
  }

  get filteredHistory(): string[] {
    const q = this.historyFilter.trim().toLowerCase()
    const list = this.hub.store.commandHistory
    if (!q) return list
    return list.filter(item => item.toLowerCase().includes(q))
  }

  tileStyle(color: string) {
    return getCommandTileStyle(color)
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    let changed = false
    if (this.ctxMenu.visible) {
      this.ctxMenu.visible = false
      changed = true
    }
    if (this.groupMenuOpen) {
      this.groupMenuOpen = false
      changed = true
    }
    if (this.historyOpen) {
      this.historyOpen = false
      changed = true
    }
    if (changed) this.cdr.detectChanges()
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.ctxMenu.visible = false
    this.groupMenuOpen = false
    this.historyOpen = false
    this.varModal.visible = false
    this.confirmModal.visible = false
    this.editModal.visible = false
    this.groupModal.visible = false
    this.resetModalPosition()
    this.cdr.detectChanges()
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
  }

  onResizeStart(ev: MouseEvent): void {
    ev.preventDefault()
    this.isResizing = true
    this.resizeStartY = ev.clientY
    this.resizeStartHeight = this.hub.store.inputBarHeight
    document.addEventListener('mousemove', this.boundResizeMove)
    document.addEventListener('mouseup', this.boundResizeUp)
  }

  private onResizeMove(ev: MouseEvent): void {
    if (!this.isResizing) return
    const delta = this.resizeStartY - ev.clientY
    this.hub.setInputBarHeight(this.resizeStartHeight + delta, false)
  }

  private onResizeEnd(): void {
    if (!this.isResizing) return
    this.isResizing = false
    document.removeEventListener('mousemove', this.boundResizeMove)
    document.removeEventListener('mouseup', this.boundResizeUp)
    this.hub.save()
  }

  onComposeKeydown(ev: KeyboardEvent): void {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault()
      this.sendManualInput(ev.ctrlKey || ev.metaKey)
      return
    }

    const el = ev.target as HTMLTextAreaElement
    const history = this.hub.store.commandHistory
    if (!history.length) return

    if (ev.key === 'ArrowUp') {
      const beforeCursor = this.manualInput.slice(0, el.selectionStart)
      if (!beforeCursor.includes('\n')) {
        ev.preventDefault()
        if (this.historyIndex === -1) {
          this.historyDraft = this.manualInput
        }
        if (this.historyIndex < history.length - 1) {
          this.historyIndex++
          this.manualInput = history[this.historyIndex]
          this.cdr.detectChanges()
          setTimeout(() => {
            el.setSelectionRange(this.manualInput.length, this.manualInput.length)
          })
        }
      }
      return
    }

    if (ev.key === 'ArrowDown' && this.historyIndex >= 0) {
      const afterCursor = this.manualInput.slice(el.selectionStart)
      if (!afterCursor.includes('\n')) {
        ev.preventDefault()
        if (this.historyIndex > 0) {
          this.historyIndex--
          this.manualInput = history[this.historyIndex]
        } else {
          this.historyIndex = -1
          this.manualInput = this.historyDraft
        }
        this.cdr.detectChanges()
        setTimeout(() => {
          el.setSelectionRange(this.manualInput.length, this.manualInput.length)
        })
      }
    }
  }

  toggleHistoryPopover(ev: MouseEvent): void {
    ev.stopPropagation()
    this.historyOpen = !this.historyOpen
    if (this.historyOpen) {
      this.historyFilter = ''
      this.groupMenuOpen = false
    }
    this.cdr.detectChanges()
  }

  pickHistoryItem(cmd: string, sendImmediately: boolean): void {
    this.manualInput = cmd
    this.historyIndex = -1
    this.historyOpen = false
    this.cdr.detectChanges()
    if (sendImmediately) {
      this.sendManualInput(false)
    } else {
      setTimeout(() => this.composeInputRef?.nativeElement.focus())
    }
  }

  sendManualInput(broadcastAll = false): void {
    const text = this.manualInput
    if (!text.trim()) return

    const target: SendTarget = broadcastAll ? 'all' : this.hub.store.sendTarget
    const targetCount = this.hub.getTargetTerminals(target).length
    if (targetCount === 0) {
      this.hub.executeRenderedCommand(text, true, this.hub.store.defaultLineDelayMs, target, {
        keepFocus: true,
        recordHistory: false,
        parseEscapes: false,
      })
      return
    }

    if (target !== 'current' && targetCount > 1 && this.hub.store.confirmOnBroadcast) {
      this.resetModalPosition()
      this.confirmModal = {
        visible: true,
        label: '',
        renderedCommand: text,
        appendNewline: true,
        lineDelayMs: this.hub.store.defaultLineDelayMs,
        target,
        targetCount,
        recordHistory: true,
        keepFocus: true,
        clearManualInput: true,
        parseEscapes: false,
      }
      this.cdr.detectChanges()
      return
    }

    this.manualInput = ''
    this.historyIndex = -1
    this.historyDraft = ''

    this.hub.executeRenderedCommand(text, true, this.hub.store.defaultLineDelayMs, target, {
      keepFocus: true,
      recordHistory: true,
      parseEscapes: false,
    })
  }

  toggleGroupMenu(): void {
    this.groupMenuOpen = !this.groupMenuOpen
    if (this.groupMenuOpen) this.historyOpen = false
    this.cdr.detectChanges()
  }

  selectGroupFromMenu(grp: CommandGroup): void {
    this.hub.setActiveGroup(grp.id)
    this.groupMenuOpen = false
    this.cdr.detectChanges()
  }

  onGroupSelectorDragOver(ev: DragEvent): void {
    if (!this.dragCmdId) return
    ev.preventDefault()
    this.dragOverGroupSelector = true
    if (!this.groupMenuOpen && !this.groupHoverTimer) {
      this.groupHoverTimer = setTimeout(() => {
        this.groupMenuOpen = true
        this.cdr.detectChanges()
      }, 220)
    }
  }

  onGroupSelectorDragLeave(): void {
    this.dragOverGroupSelector = false
    clearTimeout(this.groupHoverTimer)
    this.groupHoverTimer = null
  }

  onGroupDragOver(ev: DragEvent, grp: CommandGroup): void {
    if (!this.dragCmdId || grp.id === this.hub.activeGroup.id) return
    ev.preventDefault()
    this.dragOverGroupId = grp.id
  }

  onGroupDragLeave(grp: CommandGroup): void {
    if (this.dragOverGroupId === grp.id) {
      this.dragOverGroupId = null
    }
  }

  onGroupDrop(ev: DragEvent, grp: CommandGroup): void {
    ev.preventDefault()
    if (this.dragCmdId && grp.id !== this.hub.activeGroup.id) {
      this.hub.moveCommandToGroup(this.hub.activeGroup.id, this.dragCmdId, grp.id)
    }
    this.groupMenuOpen = false
    this.resetDrag()
  }

  onHorizontalWheel(ev: WheelEvent): void {
    const el = ev.currentTarget as HTMLElement
    if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
      el.scrollLeft += ev.deltaY
      ev.preventDefault()
    }
  }

  hasVars(command: string): boolean {
    return /\{\{[^}:]+?(?::[^}]*)?\}\}/.test(command)
  }

  buildTooltip(cmd: CommandItem): string {
    const parts = [cmd.command]
    if (!cmd.appendNewline) parts.push(this.hub.t('tipNoNewline'))
    if (cmd.confirm) parts.push(this.hub.t('tipConfirm'))
    parts.push(this.hub.t('tipDragHelp'))
    return parts.join('\n')
  }

  onCmdDragStart(ev: DragEvent, index: number, cmd: CommandItem): void {
    this.dragCmdIndex = index
    this.dragCmdId = cmd.id
    ev.dataTransfer?.setData('text/plain', cmd.id)
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move'
  }

  onCmdDragOver(ev: DragEvent, index: number): void {
    if (this.dragCmdIndex === null) return
    ev.preventDefault()
    this.dragOverCmdIndex = index
  }

  onCmdDragLeave(index: number): void {
    if (this.dragOverCmdIndex === index) {
      this.dragOverCmdIndex = null
    }
  }

  onCmdDrop(ev: DragEvent, toIndex: number): void {
    ev.preventDefault()
    if (this.dragCmdIndex !== null && this.dragCmdIndex !== toIndex) {
      this.hub.reorderCommands(this.hub.activeGroup.id, this.dragCmdIndex, toIndex)
    }
    this.resetDrag()
  }

  onCmdDragEnd(): void {
    this.resetDrag()
  }

  private resetDrag(): void {
    this.dragCmdIndex = null
    this.dragCmdId = null
    this.dragOverCmdIndex = null
    this.dragOverGroupId = null
    this.dragOverGroupSelector = false
    clearTimeout(this.groupHoverTimer)
    this.groupHoverTimer = null
    this.cdr.detectChanges()
  }

  onCmdClick(ev: MouseEvent, cmd: CommandItem): void {
    const target: SendTarget = ev.shiftKey ? 'all' : this.hub.store.sendTarget
    this.triggerCommand(cmd, target)
  }

  onCmdContextMenu(ev: MouseEvent, cmd: CommandItem): void {
    ev.preventDefault()
    ev.stopPropagation()
    const menuWidth = 190
    const x = Math.min(ev.clientX, window.innerWidth - menuWidth - 8)
    const y = window.innerHeight - ev.clientY + 6
    this.ctxMenu = { visible: true, x: Math.max(8, x), y: Math.max(40, y), cmd }
    this.cdr.detectChanges()
  }

  closeCtxMenu(): void {
    this.ctxMenu.visible = false
    this.cdr.detectChanges()
  }

  triggerCommand(cmd: CommandItem, target: SendTarget): void {
    const vars = extractVariables(cmd.command)
    if (vars.length > 0) {
      const values: Record<string, string> = {}
      vars.forEach(v => (values[v.name] = v.defaultValue))
      this.resetModalPosition()
      this.varModal = { visible: true, cmd, target, vars, values }
      this.cdr.detectChanges()
      return
    }
    this.proceedExecution(cmd, cmd.command, target)
  }

  getVarPreview(): string {
    if (!this.varModal.cmd) return ''
    return substituteVariables(this.varModal.cmd.command, this.varModal.values)
  }

  submitVarModal(): void {
    if (!this.varModal.cmd) return
    const rendered = this.getVarPreview()
    const { cmd, target } = this.varModal
    this.varModal.visible = false
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
    this.proceedExecution(cmd, rendered, target)
  }

  private proceedExecution(cmd: CommandItem, renderedCommand: string, target: SendTarget): void {
    const targetCount = this.hub.getTargetTerminals(target).length
    const needConfirm = cmd.confirm || (target !== 'current' && targetCount > 1 && this.hub.store.confirmOnBroadcast)
    if (needConfirm) {
      this.resetModalPosition()
      this.confirmModal = {
        visible: true,
        label: cmd.name,
        renderedCommand,
        appendNewline: cmd.appendNewline,
        lineDelayMs: cmd.lineDelayMs,
        target,
        targetCount,
        recordHistory: false,
        keepFocus: false,
        clearManualInput: false,
        parseEscapes: true,
      }
      this.cdr.detectChanges()
      return
    }
    this.hub.executeRenderedCommand(renderedCommand, cmd.appendNewline, cmd.lineDelayMs, target)
  }

  confirmAndExecute(): void {
    const {
      renderedCommand,
      appendNewline,
      lineDelayMs,
      target,
      recordHistory,
      keepFocus,
      clearManualInput,
      parseEscapes,
    } = this.confirmModal
    this.confirmModal.visible = false
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
    if (clearManualInput) {
      this.manualInput = ''
      this.historyIndex = -1
      this.historyDraft = ''
    }
    this.hub.executeRenderedCommand(renderedCommand, appendNewline, lineDelayMs, target, {
      recordHistory,
      keepFocus,
      parseEscapes,
    })
  }

  openEditCmdModal(cmd: CommandItem | null): void {
    this.editModal.groupId = this.hub.activeGroup.id
    if (cmd) {
      this.editModal.form = {
        id: cmd.id,
        name: cmd.name,
        command: cmd.command,
        appendNewline: cmd.appendNewline,
        confirm: cmd.confirm,
        color: cmd.color || '',
        lineDelayMs: cmd.lineDelayMs ?? this.hub.store.defaultLineDelayMs,
        description: cmd.description,
      }
    } else {
      this.editModal.form = {
        id: '',
        name: '',
        command: '',
        appendNewline: true,
        confirm: false,
        color: '',
        lineDelayMs: this.hub.store.defaultLineDelayMs,
        description: undefined,
      }
    }
    this.resetModalPosition()
    this.editModal.visible = true
    this.cdr.detectChanges()
  }

  saveEditCmdModal(): void {
    const f = this.editModal.form
    if (!f.name.trim() || !f.command) return

    if (f.id && this.editModal.groupId !== this.hub.activeGroup.id) {
      this.hub.deleteCommand(this.hub.activeGroup.id, f.id)
      f.id = ''
    }
    const parsedDelay =
      f.lineDelayMs === undefined || f.lineDelayMs === null || String(f.lineDelayMs).trim() === ''
        ? undefined
        : Math.max(0, Number(f.lineDelayMs) || 0)
    this.hub.upsertCommand(this.editModal.groupId, {
      id: f.id || undefined,
      name: f.name.trim(),
      command: f.command,
      appendNewline: f.appendNewline,
      confirm: f.confirm,
      color: f.color,
      lineDelayMs: parsedDelay,
      description: f.description,
    })
    this.editModal.visible = false
    this.cdr.detectChanges()
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
  }

  openAddGroupModal(): void {
    this.resetModalPosition()
    this.groupModal = { visible: true, name: '', matchPattern: '' }
    this.cdr.detectChanges()
  }

  saveGroupModal(): void {
    if (!this.groupModal.name.trim()) return
    this.hub.addGroup(this.groupModal.name, this.groupModal.matchPattern)
    this.groupModal.visible = false
    this.cdr.detectChanges()
    setTimeout(() => this.hub.syncHotkeySuspension(), 0)
  }
}
