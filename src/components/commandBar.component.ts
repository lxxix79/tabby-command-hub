import { ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core'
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
    <div class="ch-wrapper" *ngIf="hub.store.enabled" [class.ch-compact]="hub.store.compactMode">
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
            <div class="ch-input-shell">
              <textarea
                #composeInput
                class="ch-compose-textarea"
                [style.height.px]="hub.store.inputBarHeight"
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

      <div class="ch-modal-backdrop" *ngIf="varModal.visible" (click)="varModal.visible = false">
        <div class="ch-modal" (click)="$event.stopPropagation()">
          <div class="ch-modal-title">
            {{ hub.t('varModalTitle') }}: {{ varModal.cmd?.name }}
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
            <button class="ch-btn-secondary" (click)="varModal.visible = false">{{ hub.t('cancel') }}</button>
            <button class="ch-btn-primary" (click)="submitVarModal()">{{ hub.t('sendEnter') }}</button>
          </div>
        </div>
      </div>

      <div class="ch-modal-backdrop" *ngIf="confirmModal.visible" (click)="confirmModal.visible = false">
        <div class="ch-modal" (click)="$event.stopPropagation()">
          <div class="ch-modal-title ch-danger-title">
            {{ hub.t('confirmTitle') }}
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
            <button class="ch-btn-secondary" (click)="confirmModal.visible = false">{{ hub.t('cancel') }}</button>
            <button class="ch-btn-danger" (click)="confirmAndExecute()">{{ hub.t('confirmSend') }}</button>
          </div>
        </div>
      </div>

      <div class="ch-modal-backdrop" *ngIf="editModal.visible" (click)="editModal.visible = false">
        <div class="ch-modal ch-modal-wide" (click)="$event.stopPropagation()">
          <div class="ch-modal-title">{{ editModal.form.id ? hub.t('editCmdTitle') : hub.t('addCmdTitle') }}</div>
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
            <button class="ch-btn-secondary" (click)="editModal.visible = false">{{ hub.t('cancel') }}</button>
            <button class="ch-btn-primary" (click)="saveEditCmdModal()">{{ hub.t('save') }}</button>
          </div>
        </div>
      </div>

      <div class="ch-modal-backdrop" *ngIf="groupModal.visible" (click)="groupModal.visible = false">
        <div class="ch-modal" (click)="$event.stopPropagation()">
          <div class="ch-modal-title">{{ hub.t('addGroupTitle') }}</div>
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
            <button class="ch-btn-secondary" (click)="groupModal.visible = false">{{ hub.t('cancel') }}</button>
            <button class="ch-btn-primary" (click)="saveGroupModal()">{{ hub.t('create') }}</button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .ch-wrapper {
      position: relative;
      background: linear-gradient(180deg, rgba(34, 38, 46, 0.84) 0%, rgba(22, 25, 31, 0.92) 100%);
      backdrop-filter: blur(28px) saturate(190%);
      -webkit-backdrop-filter: blur(28px) saturate(190%);
      color: rgba(255, 255, 255, 0.92);
      border-top: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
      font-size: 12px;
      user-select: none;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    .ch-collapsed-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 12px;
      height: 24px;
      cursor: pointer;
      color: rgba(255, 255, 255, 0.72);
      transition: background 0.15s ease, color 0.15s ease;
    }
    .ch-collapsed-bar:hover {
      background: rgba(255, 255, 255, 0.06);
      color: rgba(255, 255, 255, 0.95);
    }
    .ch-brand { font-weight: 600; font-size: 11px; letter-spacing: -0.01em; }
    .ch-collapsed-meta { font-size: 11px; opacity: 0.75; }
    .ch-expand-hint { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; opacity: 0.85; }

    .ch-dock-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 7px 10px;
      min-height: 44px;
    }
    .ch-compact .ch-dock-bar {
      padding: 4px 8px;
      min-height: 36px;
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
      height: 30px;
      border-radius: 10px;
      border: 1px solid rgba(100, 181, 255, 0.45);
      background: linear-gradient(180deg, rgba(10, 132, 255, 0.92) 0%, rgba(0, 106, 224, 0.94) 100%);
      color: #ffffff;
      font-size: 12.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
      cursor: pointer;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.36), 0 2px 10px rgba(10, 132, 255, 0.32);
      transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), filter 0.14s ease, box-shadow 0.14s ease;
      white-space: nowrap;
    }
    .ch-compact .ch-group-btn { height: 26px; padding: 0 9px; border-radius: 8px; font-size: 12px; }
    .ch-group-btn:hover { filter: brightness(1.08); }
    .ch-group-btn:active { transform: scale(0.96); }
    .ch-group-btn.drag-hover { outline: 2px solid rgba(125, 211, 252, 0.9); outline-offset: 1px; }
    .ch-chevron-svg { opacity: 0.88; }

    .ch-square-icon-btn {
      width: 30px;
      height: 30px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.15);
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.11) 0%, rgba(255, 255, 255, 0.05) 100%);
      color: rgba(255, 255, 255, 0.78);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 1px 3px rgba(0, 0, 0, 0.25);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), background 0.14s ease, color 0.14s ease;
    }
    .ch-compact .ch-square-icon-btn { width: 26px; height: 26px; border-radius: 8px; }
    .ch-sm-icon-btn { width: 28px; height: 28px; }
    .ch-compact .ch-sm-icon-btn { width: 24px; height: 24px; }
    .ch-square-icon-btn:hover {
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.18) 0%, rgba(255, 255, 255, 0.09) 100%);
      color: #ffffff;
    }
    .ch-square-icon-btn:active { transform: scale(0.94); }
    .ch-square-icon-btn.active {
      border-color: rgba(10, 132, 255, 0.55);
      background: linear-gradient(180deg, rgba(10, 132, 255, 0.3) 0%, rgba(10, 132, 255, 0.15) 100%);
      color: #64b5ff;
      box-shadow: inset 0 1px 0 rgba(147, 197, 253, 0.35);
    }

    .ch-divider {
      width: 1px;
      height: 20px;
      background: rgba(255, 255, 255, 0.13);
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
      padding: 2px 1px;
    }
    .ch-commands::-webkit-scrollbar { display: none; }

    .ch-cmd-tile {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 30px;
      padding: 0 12px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      font-size: 12.5px;
      font-weight: 500;
      letter-spacing: -0.01em;
      white-space: nowrap;
      cursor: pointer;
      transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), filter 0.14s ease, box-shadow 0.14s ease;
    }
    .ch-compact .ch-cmd-tile { height: 26px; padding: 0 10px; border-radius: 8px; font-size: 12px; }
    .ch-cmd-tile:hover { filter: brightness(1.14); }
    .ch-cmd-tile:active { transform: scale(0.96); }
    .ch-cmd-tile.dragging { opacity: 0.35; }
    .ch-cmd-tile.drop-before { box-shadow: -3px 0 0 0 #0a84ff !important; }
    .ch-cmd-tile.drop-after { box-shadow: 3px 0 0 0 #0a84ff !important; }

    .ch-add-cmd-tile {
      display: inline-flex;
      align-items: center;
      height: 30px;
      padding: 0 12px;
      border-radius: 9px;
      border: 1px dashed rgba(10, 132, 255, 0.5);
      background: rgba(10, 132, 255, 0.08);
      color: #64b5ff;
      font-size: 12.5px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
      flex-shrink: 0;
      transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), background 0.14s ease, border-color 0.14s ease;
    }
    .ch-compact .ch-add-cmd-tile { height: 26px; padding: 0 10px; border-radius: 8px; font-size: 12px; }
    .ch-add-cmd-tile:hover { background: rgba(10, 132, 255, 0.17); border-color: rgba(100, 181, 255, 0.8); }
    .ch-add-cmd-tile:active { transform: scale(0.96); }

    .ch-warn-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 14px;
      height: 14px;
      border-radius: 5px;
      background: #ff453a;
      color: #fff;
      font-size: 9.5px;
      font-weight: 700;
    }
    .ch-var-badge { font-size: 10px; opacity: 0.72; font-family: ui-monospace, SFMono-Regular, monospace; }

    .ch-right-controls { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }

    .ch-glass-popover {
      background: rgba(34, 38, 46, 0.82);
      backdrop-filter: blur(36px) saturate(210%);
      -webkit-backdrop-filter: blur(36px) saturate(210%);
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 13px;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 18px 42px rgba(0, 0, 0, 0.56);
    }
    .ch-glass-sep { height: 1px; background: rgba(255, 255, 255, 0.11); margin: 4px 6px; }

    .ch-group-menu {
      position: absolute;
      left: 0;
      bottom: calc(100% + 8px);
      min-width: 184px;
      max-height: 270px;
      overflow-y: auto;
      padding: 5px;
      z-index: 9998;
    }
    .ch-group-menu-hint { font-size: 10.5px; color: #64b5ff; padding: 4px 9px 6px; }
    .ch-group-menu-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 10px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 12.5px;
      transition: background 0.12s ease;
    }
    .ch-group-menu-item:hover { background: rgba(255, 255, 255, 0.1); }
    .ch-group-menu-item.active { background: rgba(10, 132, 255, 0.26); color: #64b5ff; font-weight: 600; }
    .ch-group-menu-item.drag-target { outline: 1.5px solid #0a84ff; background: rgba(10, 132, 255, 0.28); }
    .ch-gm-count { font-size: 11px; opacity: 0.58; }
    .ch-gm-add { color: #64b5ff; font-weight: 500; }

    .ch-compose-section {
      position: relative;
      background: rgba(16, 18, 23, 0.58);
      border-top: 1px solid rgba(255, 255, 255, 0.09);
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
      width: 36px;
      height: 3px;
      border-radius: 2px;
      background: rgba(255, 255, 255, 0.16);
      transition: background 0.14s ease, width 0.14s ease;
    }
    .ch-resize-sash:hover .ch-resize-grabber,
    .ch-resize-sash.resizing .ch-resize-grabber {
      width: 56px;
      background: rgba(10, 132, 255, 0.85);
    }

    .ch-compose-row { display: flex; align-items: stretch; gap: 8px; }
    .ch-input-shell { position: relative; flex: 1 1 auto; min-width: 0; display: flex; }

    .ch-compose-textarea {
      width: 100%;
      min-height: 34px;
      max-height: 280px;
      resize: none;
      background: rgba(0, 0, 0, 0.46);
      color: rgba(255, 255, 255, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.13);
      border-radius: 10px;
      box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.45);
      padding: 8px 36px 8px 12px;
      font-size: 13px;
      line-height: 1.4;
      outline: none;
      font-family: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      user-select: text;
      box-sizing: border-box;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .ch-compose-textarea::placeholder { color: rgba(255, 255, 255, 0.36); }
    .ch-compose-textarea:focus {
      border-color: rgba(10, 132, 255, 0.7);
      box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.45), 0 0 0 2.5px rgba(10, 132, 255, 0.22);
    }

    .ch-history-btn {
      position: absolute;
      right: 6px;
      top: 50%;
      transform: translateY(-50%);
      width: 24px;
      height: 24px;
      border-radius: 7px;
      border: 1px solid rgba(255, 255, 255, 0.13);
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.1) 0%, rgba(255, 255, 255, 0.04) 100%);
      color: rgba(255, 255, 255, 0.72);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: all 0.14s ease;
    }
    .ch-history-btn:hover,
    .ch-history-btn.open {
      background: rgba(10, 132, 255, 0.28);
      border-color: rgba(10, 132, 255, 0.6);
      color: #ffffff;
    }

    .ch-history-popover {
      position: absolute;
      left: 0;
      right: 0;
      bottom: calc(100% + 8px);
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
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(255, 255, 255, 0.04);
    }
    .ch-hist-title { font-size: 11.5px; font-weight: 600; white-space: nowrap; opacity: 0.85; }
    .ch-hist-search {
      flex: 1;
      background: rgba(0, 0, 0, 0.36);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 7px;
      color: inherit;
      padding: 4px 9px;
      font-size: 11.5px;
      outline: none;
      user-select: text;
    }
    .ch-hist-search:focus { border-color: rgba(10, 132, 255, 0.65); }
    .ch-hist-clear { border: none; background: transparent; color: #ff6961; font-size: 11.5px; font-weight: 500; cursor: pointer; }
    .ch-hist-list { overflow-y: auto; max-height: 200px; padding: 5px; }
    .ch-hist-empty { padding: 16px; text-align: center; font-size: 12px; opacity: 0.55; }
    .ch-hist-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 9px;
      border-radius: 8px;
      cursor: pointer;
      transition: background 0.12s ease;
    }
    .ch-hist-item:hover { background: rgba(255, 255, 255, 0.09); }
    .ch-hist-cmd {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: rgba(255, 255, 255, 0.9);
      font-size: 12px;
      font-family: "SF Mono", ui-monospace, monospace;
    }
    .ch-hist-send-mini {
      border: 1px solid rgba(10, 132, 255, 0.4);
      background: rgba(10, 132, 255, 0.2);
      color: #64b5ff;
      border-radius: 6px;
      padding: 1px 7px;
      font-size: 11px;
      cursor: pointer;
      flex-shrink: 0;
    }

    .ch-compose-controls { display: flex; align-items: stretch; gap: 8px; flex-shrink: 0; }

    .ch-segmented {
      display: inline-flex;
      align-items: stretch;
      padding: 3px;
      border-radius: 10px;
      background: rgba(0, 0, 0, 0.34);
      border: 1px solid rgba(255, 255, 255, 0.1);
      box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.38);
      gap: 2px;
    }
    .ch-seg-btn {
      padding: 0 12px;
      border-radius: 7.5px;
      border: 1px solid transparent;
      background: transparent;
      color: rgba(255, 255, 255, 0.62);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.16s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .ch-seg-btn:hover { color: rgba(255, 255, 255, 0.9); }
    .ch-seg-btn.active {
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.18) 0%, rgba(255, 255, 255, 0.1) 100%);
      border-color: rgba(255, 255, 255, 0.18);
      color: #ffffff;
      font-weight: 600;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 1px 4px rgba(0, 0, 0, 0.32);
    }

    .ch-send-btn {
      padding: 0 16px;
      min-height: 34px;
      border-radius: 10px;
      border: 1px solid rgba(100, 181, 255, 0.45);
      background: linear-gradient(180deg, rgba(10, 132, 255, 0.92) 0%, rgba(0, 106, 224, 0.94) 100%);
      color: #ffffff;
      font-size: 12.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
      cursor: pointer;
      white-space: nowrap;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.36), 0 2px 10px rgba(10, 132, 255, 0.32);
      transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), filter 0.14s ease;
    }
    .ch-send-btn:hover { filter: brightness(1.08); }
    .ch-send-btn:active { transform: scale(0.96); }

    .ch-context-menu { position: fixed; min-width: 185px; padding: 5px; z-index: 9999; }
    .ch-ctx-item { padding: 7px 10px; border-radius: 8px; cursor: pointer; font-size: 12.5px; transition: background 0.12s ease; }
    .ch-ctx-item:hover { background: rgba(255, 255, 255, 0.11); }
    .ch-ctx-item.danger { color: #ff6961; }

    .ch-modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.48);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 10000;
    }
    .ch-modal {
      width: 420px;
      max-width: 92vw;
      background: rgba(34, 38, 46, 0.86);
      backdrop-filter: blur(36px) saturate(200%);
      -webkit-backdrop-filter: blur(36px) saturate(200%);
      color: rgba(255, 255, 255, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 16px;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 24px 56px rgba(0, 0, 0, 0.62);
      overflow: hidden;
    }
    .ch-modal-wide { width: 500px; }
    .ch-modal-title {
      padding: 14px 18px;
      font-weight: 600;
      font-size: 14px;
      letter-spacing: -0.01em;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .ch-danger-title { color: #ff6961; }
    .ch-confirm-sub { font-size: 11.5px; font-weight: 500; opacity: 0.82; }
    .ch-badge-broadcast {
      background: rgba(10, 132, 255, 0.25);
      border: 1px solid rgba(10, 132, 255, 0.45);
      color: #64b5ff;
      font-size: 10.5px;
      padding: 2px 7px;
      border-radius: 6px;
    }
    .ch-modal-body { padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; }
    .ch-modal-footer {
      padding: 12px 18px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      background: rgba(0, 0, 0, 0.14);
    }

    .ch-row { display: flex; gap: 10px; align-items: center; }
    .flex-1 { flex: 1; }
    .ch-field { display: flex; flex-direction: column; gap: 5px; }
    .ch-field label { font-size: 11.5px; color: rgba(255, 255, 255, 0.68); font-weight: 500; }
    .ch-field input,
    .ch-field textarea,
    .ch-field select {
      background: rgba(0, 0, 0, 0.36);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: inherit;
      border-radius: 9px;
      padding: 7px 10px;
      font-size: 12.5px;
      outline: none;
      font-family: inherit;
      user-select: text;
    }
    .ch-field textarea { font-family: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; resize: vertical; }
    .ch-field input:focus,
    .ch-field textarea:focus,
    .ch-field select:focus {
      border-color: rgba(10, 132, 255, 0.72);
      box-shadow: 0 0 0 2.5px rgba(10, 132, 255, 0.22);
    }

    .ch-options-row { justify-content: space-between; flex-wrap: wrap; }
    .ch-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; cursor: pointer; }
    .ch-inline-field { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: rgba(255, 255, 255, 0.75); }
    .ch-inline-field input {
      background: rgba(0, 0, 0, 0.36);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: inherit;
      border-radius: 7px;
      padding: 4px 7px;
      font-size: 12px;
    }

    .ch-colors { display: flex; gap: 7px; flex-wrap: wrap; }
    .ch-color-tile-choice {
      padding: 5px 12px;
      border-radius: 8px;
      border: 1px solid transparent;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: transform 0.12s ease;
    }
    .ch-color-tile-choice:active { transform: scale(0.95); }
    .ch-color-tile-choice.selected { outline: 2px solid rgba(255, 255, 255, 0.9); outline-offset: 1px; }

    .ch-preview-box {
      background: rgba(0, 0, 0, 0.42);
      border: 1px solid rgba(255, 255, 255, 0.11);
      border-radius: 10px;
      padding: 9px 11px;
      max-height: 120px;
      overflow: auto;
    }
    .ch-preview-label { font-size: 11px; opacity: 0.6; margin-bottom: 4px; }
    .ch-preview-box code {
      white-space: pre-wrap;
      word-break: break-all;
      font-size: 12px;
      color: #64b5ff;
      font-family: "SF Mono", ui-monospace, monospace;
    }
    .ch-confirm-name { margin: 0; font-weight: 600; }

    .ch-btn-primary, .ch-btn-secondary, .ch-btn-danger {
      border: 1px solid transparent;
      border-radius: 9px;
      padding: 7px 16px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: transform 0.12s ease, filter 0.12s ease;
    }
    .ch-btn-primary:hover, .ch-btn-secondary:hover, .ch-btn-danger:hover { filter: brightness(1.08); }
    .ch-btn-primary:active, .ch-btn-secondary:active, .ch-btn-danger:active { transform: scale(0.96); }
    .ch-btn-primary {
      background: linear-gradient(180deg, #0a84ff 0%, #006ae0 100%);
      border-color: rgba(100, 181, 255, 0.45);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
      color: #fff;
    }
    .ch-btn-secondary {
      background: rgba(255, 255, 255, 0.11);
      border-color: rgba(255, 255, 255, 0.14);
      color: inherit;
    }
    .ch-btn-danger {
      background: linear-gradient(180deg, #ff453a 0%, #d93025 100%);
      border-color: rgba(255, 138, 128, 0.45);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3);
      color: #fff;
    }
  `],
})
export class CommandBarComponent implements OnInit, OnDestroy {
  @ViewChild('composeInput') composeInputRef?: ElementRef<HTMLTextAreaElement>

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
  private resizeStartHeight = 38
  private boundResizeMove = (ev: MouseEvent) => this.onResizeMove(ev)
  private boundResizeUp = () => this.onResizeEnd()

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

  ngOnDestroy(): void {
    this.sub.unsubscribe()
    clearTimeout(this.groupHoverTimer)
    document.removeEventListener('mousemove', this.boundResizeMove)
    document.removeEventListener('mouseup', this.boundResizeUp)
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
    this.cdr.detectChanges()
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
    this.proceedExecution(cmd, rendered, target)
  }

  private proceedExecution(cmd: CommandItem, renderedCommand: string, target: SendTarget): void {
    const targetCount = this.hub.getTargetTerminals(target).length
    const needConfirm = cmd.confirm || (target !== 'current' && targetCount > 1 && this.hub.store.confirmOnBroadcast)
    if (needConfirm) {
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
  }

  openAddGroupModal(): void {
    this.groupModal = { visible: true, name: '', matchPattern: '' }
    this.cdr.detectChanges()
  }

  saveGroupModal(): void {
    if (!this.groupModal.name.trim()) return
    this.hub.addGroup(this.groupModal.name, this.groupModal.matchPattern)
    this.groupModal.visible = false
    this.cdr.detectChanges()
  }
}
