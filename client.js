// dsh-archived-delete - client half.
//
// Integration uses only the host's public slot contract:
//   sidebar.workspaces.session.row.action  archived-row Delete / Manage buttons
//   sidebar.workspaces.session.menu.item   the same two actions for the row menu
//   shell.overlay                          the batch manager and confirmation dialog
//
// The host half owns real deletion (session log + archive record + workspace
// accounting); this half never hides rows locally.
window.__ModuleLoader__.load({
  id: 'dsh-archived-delete',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    const React = require('react')
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    const {
      Button, Checkbox, IconChecklistOutlineRegular, IconTrashOutlineRegular, Modal, Tooltip,
    } = primitives
    const { useMemo, useSyncExternalStore } = React
    const h = React.createElement
    const NS = 'archivedDelete'
    const ROUTE = '/api-ext/archived-delete/delete'
    const BATCH = 100

    const zh = {
      'row.delete': '删除已归档对话',
      'row.manage': '批量管理已归档对话',
      'menu.delete': '删除已归档对话',
      'menu.manage': '批量管理已归档对话…',
      'manager.title': '管理已归档对话',
      'manager.desc': '这里只列出已归档对话。删除会永久移除会话日志、附件、投影缓存、归档记录与用量记录，无法恢复。',
      'manager.empty': '暂无已归档对话',
      'manager.selectAll': '全选',
      'manager.selected': '已选 {n} 个',
      'manager.deleteSelected': '删除所选',
      'manager.deleteAll': '删除全部（{n}）',
      'manager.close': '关闭',
      'confirm.title': '永久删除对话？',
      'confirm.one': '将永久删除“{title}”的会话日志、附件、投影缓存、归档记录与用量记录，此操作无法恢复。',
      'confirm.many': '将永久删除以下 {n} 个已归档对话的会话日志、附件、投影缓存、归档记录与用量记录，此操作无法恢复。',
      'confirm.more': '另有 {n} 个未列出',
      'confirm.cancel': '取消',
      'confirm.back': '返回',
      'confirm.action': '永久删除',
      'confirm.busy': '正在删除…',
      'error': '删除失败：',
      'partial': '部分对话删除失败：',
      'untitled': '未命名对话',
      'close': '关闭',
    }

    const en = {
      'row.delete': 'Delete archived conversation',
      'row.manage': 'Manage archived conversations',
      'menu.delete': 'Delete archived conversation',
      'menu.manage': 'Manage archived conversations…',
      'manager.title': 'Manage archived conversations',
      'manager.desc': 'Only archived conversations are listed. Deleting permanently removes the session log, attachments, indexes, archive record, and usage records; this cannot be undone.',
      'manager.empty': 'No archived conversations',
      'manager.selectAll': 'Select all',
      'manager.selected': '{n} selected',
      'manager.deleteSelected': 'Delete selected',
      'manager.deleteAll': 'Delete all ({n})',
      'manager.close': 'Close',
      'confirm.title': 'Permanently delete conversation?',
      'confirm.one': 'This permanently deletes the session log, attachments, indexes, archive record, and usage records of “{title}”. This cannot be undone.',
      'confirm.many': 'This permanently deletes the session logs, attachments, indexes, archive records, and usage records of the following {n} archived conversations. This cannot be undone.',
      'confirm.more': '{n} more not listed',
      'confirm.cancel': 'Cancel',
      'confirm.back': 'Back',
      'confirm.action': 'Delete permanently',
      'confirm.busy': 'Deleting…',
      'error': 'Delete failed: ',
      'partial': 'Some conversations could not be deleted: ',
      'untitled': 'Untitled conversation',
      'close': 'Close',
    }

    const EMPTY_WORKSPACES = { items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
    const EMPTY_SESSIONS = { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }

    const noWorkspaces = selector => selector(EMPTY_WORKSPACES)
    const noSessions = selector => selector(EMPTY_SESSIONS)

    function formatTime(value) {
      if (typeof value !== 'number' || value <= 0) return ''
      try {
        return new Date(value).toLocaleString()
      } catch {
        return ''
      }
    }

    function projectName(cwd) {
      if (typeof cwd !== 'string' || cwd === '') return ''
      const parts = cwd.split(/[\\/]+/).filter(Boolean)
      return parts.length > 0 ? parts[parts.length - 1] : cwd
    }

    function createStore() {
      let snapshot = {
        view: 'closed',
        origin: 'single',
        selected: [],
        confirmIds: [],
        busy: false,
        error: '',
      }
      const listeners = new Set()
      const update = patch => {
        snapshot = { ...snapshot, ...patch }
        for (const listener of [...listeners]) listener()
      }
      return {
        get: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        openSingle(id) {
          update({ view: 'confirm', origin: 'single', selected: [id], confirmIds: [id], busy: false, error: '' })
        },
        openManager() {
          update({ view: 'manager', origin: 'manager', selected: [], confirmIds: [], busy: false, error: '' })
        },
        requestDelete(ids, origin) {
          update({ view: 'confirm', origin, confirmIds: [...new Set(ids)], busy: false, error: '' })
        },
        back() {
          if (snapshot.origin === 'manager') update({ view: 'manager', confirmIds: [], busy: false, error: '' })
          else update({ view: 'closed', origin: 'single', selected: [], confirmIds: [], busy: false, error: '' })
        },
        close() {
          update({ view: 'closed', origin: 'single', selected: [], confirmIds: [], busy: false, error: '' })
        },
        toggle(id) {
          const next = new Set(snapshot.selected)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          update({ selected: [...next] })
        },
        setSelected(ids) {
          update({ selected: [...new Set(ids)] })
        },
        setError(error) {
          update({ error, busy: false })
        },
        setBusy(busy) {
          update({ busy })
        },
        setConfirmIds(ids) {
          update({ confirmIds: [...new Set(ids)], busy: false })
        },
      }
    }

    function useStore(store) {
      return useSyncExternalStore(store.subscribe, store.get, store.get)
    }

    function makeRowAction(kind, t, store) {
      return function ArchivedDeleteRowAction(props) {
        const sessionId = props.sessionId
        const useWorkspaces = typeof props.useWorkspaces === 'function' ? props.useWorkspaces : noWorkspaces
        const archived = useWorkspaces(snapshot => snapshot.archivedSessionIds.includes(sessionId))
        if (!archived) return null
        const label = t(kind === 'delete' ? 'row.delete' : 'row.manage')
        const Icon = kind === 'delete' ? IconTrashOutlineRegular : IconChecklistOutlineRegular
        const className = kind === 'delete' ? 'ad-icon-button ad-icon-danger' : 'ad-icon-button'
        return h(Tooltip, { label, side: 'bottom', align: 'end', delayMs: 500, portal: true },
          h('button', {
            type: 'button',
            className,
            'aria-label': label,
            title: label,
            onClick: event => {
              event.preventDefault()
              event.stopPropagation()
              if (kind === 'delete') store.openSingle(sessionId)
              else store.openManager()
            },
          }, h(Icon, { size: 14 })))
      }
    }

    function makeMenuItem(kind, t, store) {
      return function ArchivedDeleteMenuItem(props) {
        const sessionId = props.sessionId
        const useWorkspaces = typeof props.useWorkspaces === 'function' ? props.useWorkspaces : noWorkspaces
        const archived = useWorkspaces(snapshot => snapshot.archivedSessionIds.includes(sessionId))
        const archivedCount = useWorkspaces(snapshot => snapshot.archivedSessionIds.length)
        const openState = typeof props.useMenuOpenState === 'function' ? props.useMenuOpenState() : [true, () => {}]
        const dismiss = () => { if (typeof openState[1] === 'function') openState[1](false) }
        if (kind === 'delete') {
          if (!archived) return null
        } else if (archivedCount === 0) {
          return null
        }
        const label = t(kind === 'delete' ? 'menu.delete' : 'menu.manage')
        const Icon = kind === 'delete' ? IconTrashOutlineRegular : IconChecklistOutlineRegular
        return h('button', {
          type: 'button',
          role: 'menuitem',
          className: kind === 'delete' ? 'ad-menu-item ad-menu-danger' : 'ad-menu-item',
          onClick: () => {
            dismiss()
            if (kind === 'delete') store.openSingle(sessionId)
            else store.openManager()
          },
        }, h(Icon, { size: 14 }), h('span', null, label))
      }
    }

    function ManagerRow({ row, checked, t, onToggle, onDelete }) {
      return h('div', { className: 'ad-row' },
        h('div', { className: 'ad-row-main' },
          h(Checkbox, { checked, onChange: next => { onToggle(next) }, label: row.title }),
          row.meta !== '' ? h('div', { className: 'ad-row-meta' }, row.meta) : null),
        h('button', {
          type: 'button',
          className: 'ad-row-delete',
          'aria-label': t('row.delete'),
          title: t('row.delete'),
          onClick: () => { onDelete() },
        }, h(IconTrashOutlineRegular, { size: 14 })))
    }

    function ArchivedDeleteOverlay(props) {
      const { store, t, refresh, workspaces } = props
      const state = useStore(store)
      const useSessions = typeof props.useSessions === 'function' ? props.useSessions : noSessions
      const useWorkspaces = typeof props.useWorkspaces === 'function' ? props.useWorkspaces : noWorkspaces
      const sessionsState = useSessions(snapshot => snapshot)
      const workspacesState = useWorkspaces(snapshot => snapshot)

      const rows = useMemo(() => {
        const archivedIds = Array.isArray(workspacesState.archivedSessionIds) ? workspacesState.archivedSessionIds : []
        const list = archivedIds.map(id => {
          const session = sessionsState.byId ? sessionsState.byId[id] : undefined
          const title = session && typeof session.displayTitle === 'string' && session.displayTitle !== ''
            ? session.displayTitle
            : (session && typeof session.title === 'string' && session.title !== '' ? session.title : t('untitled'))
          const meta = [projectName(session && session.cwd), formatTime(session && session.updatedAt)].filter(Boolean).join(' · ')
          return { id, title, meta: meta !== '' ? meta : id, updatedAt: (session && session.updatedAt) || 0 }
        })
        return list.sort((a, b) => b.updatedAt - a.updatedAt)
      }, [sessionsState, workspacesState, t])

      const rowById = useMemo(() => new Map(rows.map(row => [row.id, row])), [rows])
      const selected = useMemo(() => new Set(state.selected), [state.selected])
      const selectedRows = rows.filter(row => selected.has(row.id))
      const confirmRows = state.confirmIds.map(id => rowById.get(id) || { id, title: id, meta: '' })
      const allSelected = rows.length > 0 && rows.every(row => selected.has(row.id))

      if (state.view === 'closed') return null

      const close = () => { if (!state.busy) store.close() }
      const back = () => { if (!state.busy) store.back() }
      const toggleAll = next => { store.setSelected(next ? rows.map(row => row.id) : []) }
      const askSelected = () => { if (selectedRows.length > 0) store.requestDelete(selectedRows.map(row => row.id), 'manager') }
      const askAll = () => { if (rows.length > 0) store.requestDelete(rows.map(row => row.id), 'manager') }
      const askOne = id => { store.requestDelete([id], 'manager') }

      const waitCleared = async ids => {
        const source = workspaces && workspaces.list
        if (!source || typeof source.getSnapshot !== 'function') return
        const deadline = Date.now() + 2500
        while (Date.now() < deadline) {
          const archived = new Set((source.getSnapshot().archivedSessionIds) || [])
          if (ids.every(id => !archived.has(id))) return
          await new Promise(resolve => setTimeout(resolve, 80))
        }
      }

      const confirm = async () => {
        if (state.busy || state.confirmIds.length === 0) return
        const ids = [...state.confirmIds]
        store.setBusy(true)
        try {
          const results = []
          for (let index = 0; index < ids.length; index += BATCH) {
            const chunk = ids.slice(index, index + BATCH)
            const response = await fetch(ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ sessionIds: chunk }),
            })
            const payload = await response.json().catch(() => ({}))
            if (!response.ok || payload.ok !== true && !Array.isArray(payload.value && payload.value.results)) {
              const message = payload && payload.error && payload.error.message
                ? payload.error.message
                : 'HTTP ' + response.status
              throw new Error(message)
            }
            const chunkResults = payload && payload.value && Array.isArray(payload.value.results) ? payload.value.results : []
            results.push(...chunkResults)
          }
          const failed = results.filter(result => result.ok !== true)
          await refresh()
          await waitCleared(ids)
          if (failed.length === 0) {
            store.close()
          } else {
            const detail = failed.map(result => {
              const message = result.error && result.error.message ? result.error.message : 'unknown'
              return result.id + ': ' + message
            }).join('; ')
            store.setConfirmIds(failed.map(result => result.id))
            store.setError(t('partial') + detail)
            store.setSelected(failed.map(result => result.id))
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          store.setError(t('error') + message)
          try { await refresh() } catch { /* keep the original error visible */ }
        }
      }

      if (state.view === 'manager') {
        return h(Modal, {
          open: true,
          onClose: close,
          title: t('manager.title'),
          description: t('manager.desc'),
          closeLabel: t('close'),
          className: 'ad-manager-modal',
          footer: h(React.Fragment, null,
            h(Button, { variant: 'outline', disabled: state.busy, onClick: close }, t('manager.close')),
            h(Button, {
              variant: 'outline',
              className: 'ad-danger-button',
              disabled: state.busy || selectedRows.length === 0,
              onClick: askSelected,
            }, t('manager.deleteSelected') + (selectedRows.length > 0 ? ' (' + selectedRows.length + ')' : ''))),
        }, h('div', { className: 'ad-toolbar' },
          h(Checkbox, { checked: allSelected, onChange: toggleAll, label: t('manager.selectAll'), disabled: rows.length === 0 }),
          h('span', { className: 'ad-count' }, t('manager.selected', { n: selectedRows.length })),
          h('button', {
            type: 'button',
            className: 'ad-delete-all',
            disabled: state.busy || rows.length === 0,
            onClick: askAll,
          }, t('manager.deleteAll', { n: rows.length }))),
        state.error !== '' ? h('div', { className: 'ad-error', role: 'alert' }, state.error) : null,
        rows.length === 0
          ? h('div', { className: 'ad-empty' }, t('manager.empty'))
          : h('div', { className: 'ad-list', role: 'group', 'aria-label': t('manager.title') },
            rows.map(row => h(ManagerRow, {
              key: row.id,
              row,
              checked: selected.has(row.id),
              t,
              onToggle: () => { store.toggle(row.id) },
              onDelete: () => { askOne(row.id) },
            }))),
        state.busy ? h('div', { className: 'ad-busy', role: 'status' }, t('confirm.busy')) : null)
      }

      const many = confirmRows.length > 1
      const shown = many ? confirmRows.slice(0, 8) : []
      const more = many ? confirmRows.length - shown.length : 0
      const description = many
        ? t('confirm.many', { n: confirmRows.length })
        : t('confirm.one', { title: confirmRows[0] ? confirmRows[0].title : '' })
      return h(Modal, {
        open: true,
        onClose: close,
        title: t('confirm.title'),
        description,
        closeLabel: t('close'),
        className: many ? 'ad-manager-modal' : '',
        footer: h(React.Fragment, null,
          h(Button, { variant: 'outline', disabled: state.busy, onClick: back },
            state.origin === 'manager' ? t('confirm.back') : t('confirm.cancel')),
          h(Button, {
            variant: 'outline',
            className: 'ad-danger-button',
            disabled: state.busy || confirmRows.length === 0,
            onClick: confirm,
          }, state.busy ? t('confirm.busy') : t('confirm.action'))),
      },
      state.error !== '' ? h('div', { className: 'ad-error', role: 'alert' }, state.error) : null,
      many
        ? h('div', { className: 'ad-confirm-list' },
          h('ul', null, shown.map(row => h('li', { key: row.id, title: row.meta }, row.title))),
          more > 0 ? h('div', { className: 'ad-count' }, t('confirm.more', { n: more })) : null)
        : null,
      state.busy ? h('div', { className: 'ad-busy', role: 'status' }, t('confirm.busy')) : null)
    }

    const CSS = [
      '.ad-icon-button{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}',
      '@media (hover:hover){.ad-icon-button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.ad-icon-danger{color:var(--dsw-alias-state-error-primary)}',
      '@media (hover:hover){.ad-icon-danger:hover{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}}',
      '.ad-menu-item{display:flex;align-items:center;gap:8px;width:100%;padding:6px 12px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}',
      '@media (hover:hover){.ad-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.ad-menu-danger{color:var(--dsw-alias-state-error-primary)}',
      '@media (hover:hover){.ad-menu-danger:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}}',
      '.ad-manager-modal.ad-manager-modal{width:min(560px,100%)}',
      '.ad-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}',
      '.ad-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}',
      '.ad-delete-all{padding:2px 6px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-state-error-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}',
      '@media (hover:hover){.ad-delete-all:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}}',
      '.ad-delete-all:disabled{opacity:.5;cursor:default}',
      '.ad-list{display:flex;flex-direction:column;max-height:min(52vh,420px);overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1)}',
      '.ad-row{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.ad-row:last-child{border-bottom:0}',
      '@media (hover:hover){.ad-row:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.ad-row-main{display:flex;flex-direction:column;min-width:0;flex:1 1 auto}',
      '.ad-row-main label{min-width:0;max-width:100%}',
      '.ad-row-main label span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ad-row-meta{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ad-row-delete{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}',
      '@media (hover:hover){.ad-row-delete:hover{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}}',
      '.ad-empty{padding:24px 12px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}',
      '.ad-error{margin-top:12px;padding:8px 10px;border:1px solid var(--dsw-alias-state-error-secondary);border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:20px;word-break:break-word}',
      '.ad-confirm-list{margin-top:12px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1)}',
      '.ad-confirm-list ul{margin:0;padding-inline-start:18px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.ad-confirm-list li{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ad-busy{margin-top:12px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}',
      '.ad-danger-button{color:var(--dsw-alias-state-error-primary)}',
      '@media (hover:hover){.ad-danger-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}}',
    ].join('\n')

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, 'zh', zh), 'archived-delete: locale zh')
      ctx.effect(() => ctx.locale.register(NS, 'en', en), 'archived-delete: locale en')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.archivedDelete = ''
        style.textContent = CSS
        document.head.append(style)
        return () => style.remove()
      }, 'archived-delete: styles')

      const store = createStore()
      const refresh = () => ctx.sessions.refresh()

      const deleteRow = makeRowAction('delete', t, store)
      const manageRow = makeRowAction('manage', t, store)
      const deleteMenu = makeMenuItem('delete', t, store)
      const manageMenu = makeMenuItem('manage', t, store)

      ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register(
        { name: 'sidebar.workspaces.session.row.action', id: 'archived-delete.delete-row', order: 150 },
        deleteRow,
      ))
      ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register(
        { name: 'sidebar.workspaces.session.row.action', id: 'archived-delete.manage-row', order: 151 },
        manageRow,
      ))
      ctx.slots.inject('sidebar.workspaces.session.menu.item', () => (function* () {
        yield ctx.slots.register(
          { name: 'sidebar.workspaces.session.menu.item', id: 'archived-delete.delete-menu', order: 408 },
          deleteMenu,
        )
        yield ctx.slots.register(
          { name: 'sidebar.workspaces.session.menu.item', id: 'archived-delete.manage-menu', order: 409 },
          manageMenu,
        )
      })())
      ctx.slots.inject('shell.overlay', () => ctx.slots.register(
        { name: 'shell.overlay', id: 'archived-delete.dialog', order: 40 },
        props => ArchivedDeleteOverlay({ ...props, store, t, refresh, workspaces: ctx.workspaces }),
      ))
    }

    exports.apply = apply
    exports.inject = ['sessions', 'workspaces', 'locale', 'slots']
    return module.exports
  },
})
