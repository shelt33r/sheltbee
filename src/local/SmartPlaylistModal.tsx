import { Plus, Trash2 } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { useSheet, type SheetRequest } from '../app/sheetStore'
import { toast } from '../app/toast'
import { Button, IconButton } from '../components/controls'
import { pluralRu } from '../lib/format'
import {
  evaluateSmartPlaylist,
  SMART_FIELD_META,
  SMART_OP_LABELS,
  useSmartPlaylists,
  type SmartPlaylist,
  type SmartRule,
  type SmartRuleField,
  type SmartRuleOp,
  type SmartSortBy,
} from './smartPlaylists'
import s from './SmartPlaylistModal.module.css'
import { useLocalLibrary } from './store'

const FIELD_KEYS = Object.keys(SMART_FIELD_META) as SmartRuleField[]

function defaultOpForField(field: SmartRuleField): SmartRuleOp {
  return SMART_FIELD_META[field].kind === 'number' ? 'gte' : 'contains'
}

function opsForField(field: SmartRuleField): SmartRuleOp[] {
  return SMART_FIELD_META[field].kind === 'number'
    ? ['gte', 'lte', 'equals', 'notEquals']
    : ['contains', 'equals', 'notEquals']
}

function newRule(): SmartRule {
  return {
    id: `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    field: 'genre',
    op: 'contains',
    value: '',
  }
}

export function SmartPlaylistEditorBody({ req }: { req: Extract<SheetRequest, { kind: 'smart-playlist-editor' }> }) {
  const close = useSheet((x) => x.close)
  const tracks = useLocalLibrary((x) => x.tracks)
  const editing = req.playlist

  const [name, setName] = useState(editing?.name ?? '')
  const [matchMode, setMatchMode] = useState<'all' | 'any'>(editing?.matchMode ?? 'all')
  const [rules, setRules] = useState<SmartRule[]>(
    editing?.rules.length ? editing.rules.map((r) => ({ ...r })) : [newRule()],
  )
  const [sortBy, setSortBy] = useState<SmartSortBy>(editing?.sortBy ?? 'rating')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(editing?.sortDir ?? 'desc')
  const [limit, setLimit] = useState(editing?.limit ? String(editing.limit) : '')
  const [error, setError] = useState('')

  const previewCount = useMemo(() => {
    const draft: SmartPlaylist = {
      id: 'preview',
      name: name.trim() || 'Preview',
      matchMode,
      rules,
      sortBy,
      sortDir,
      limit: limit.trim() ? Number.parseInt(limit, 10) || undefined : undefined,
    }
    return evaluateSmartPlaylist(draft, tracks).length
  }, [name, matchMode, rules, sortBy, sortDir, limit, tracks])

  const updateRule = (id: string, patch: Partial<SmartRule>) => {
    setRules((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r
        const next = { ...r, ...patch }
        if (patch.field && SMART_FIELD_META[patch.field].kind !== SMART_FIELD_META[r.field].kind) {
          next.op = defaultOpForField(patch.field)
        }
        return next
      }),
    )
  }

  const removeRule = (id: string) => {
    setRules((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError('Укажите название умного плейлиста')
      return
    }
    const validRules = rules.filter((r) => r.value.trim().length > 0)
    if (!validRules.length) {
      setError('Добавьте хотя бы одно заполненное правило')
      return
    }
    const parsedLimit = limit.trim() ? Number.parseInt(limit, 10) : undefined
    const payload = {
      name: trimmedName,
      matchMode,
      rules: validRules,
      sortBy,
      sortDir,
      limit: parsedLimit && parsedLimit > 0 ? parsedLimit : undefined,
    }
    const store = useSmartPlaylists.getState()
    if (editing) {
      store.updatePlaylist(editing.id, payload)
      toast(`Умный плейлист «${trimmedName}» обновлён`, 'info')
    } else {
      store.createPlaylist(payload)
      toast(`Умный плейлист «${trimmedName}» создан`, 'added')
    }
    close()
  }

  return (
    <form className={s.form} onSubmit={submit}>
      <div className={s.header}>
        <h2 className={s.title}>{editing ? 'Редактировать умный плейлист' : 'Новый умный плейлист'}</h2>
        <span className={s.previewPill}>
          Совпадает: {previewCount} {pluralRu(previewCount, 'трек', 'трека', 'треков')}
        </span>
      </div>

      <label className={s.field}>
        <span className={s.label}>Название</span>
        <input
          className={s.input}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Например: Ночной FLAC"
          autoFocus
        />
      </label>

      <div className={s.matchRow}>
        <span className={s.label}>Условие:</span>
        <select
          className={s.select}
          value={matchMode}
          onChange={(e) => setMatchMode(e.target.value === 'any' ? 'any' : 'all')}
        >
          <option value="all">Соответствует всем правилам (И)</option>
          <option value="any">Соответствует любому правилу (ИЛИ)</option>
        </select>
      </div>

      <div className={s.rulesList}>
        {rules.map((rule) => {
          const fieldKind = SMART_FIELD_META[rule.field].kind
          const ops = opsForField(rule.field)
          return (
            <div key={rule.id} className={s.ruleRow}>
              <select
                className={s.select}
                value={rule.field}
                onChange={(e) => updateRule(rule.id, { field: e.target.value as SmartRuleField })}
              >
                {FIELD_KEYS.map((f) => (
                  <option key={f} value={f}>
                    {SMART_FIELD_META[f].label}
                  </option>
                ))}
              </select>

              <select
                className={s.select}
                value={ops.includes(rule.op) ? rule.op : ops[0]}
                onChange={(e) => updateRule(rule.id, { op: e.target.value as SmartRuleOp })}
              >
                {ops.map((op) => (
                  <option key={op} value={op}>
                    {SMART_OP_LABELS[op]}
                  </option>
                ))}
              </select>

              <input
                className={s.input}
                type={fieldKind === 'number' ? 'number' : 'text'}
                value={rule.value}
                placeholder={fieldKind === 'number' ? 'Число' : 'Значение'}
                onChange={(e) => updateRule(rule.id, { value: e.target.value })}
              />

              <IconButton
                size={30}
                label="Удалить правило"
                disabled={rules.length <= 1}
                onClick={() => removeRule(rule.id)}
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
          )
        })}
      </div>

      <div>
        <Button onClick={() => setRules((prev) => [...prev, newRule()])}>
          <Plus size={14} strokeWidth={2.2} /> Добавить правило
        </Button>
      </div>

      <div className={s.sortGrid}>
        <label className={s.field}>
          <span className={s.label}>Сортировка</span>
          <select
            className={s.select}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SmartSortBy)}
          >
            <option value="rating">По рейтингу</option>
            <option value="playCount">По прослушиваниям</option>
            <option value="addedAt">По дате добавления</option>
            <option value="title">По названию</option>
            <option value="year">По году</option>
            <option value="duration">По длительности</option>
          </select>
        </label>

        <label className={s.field}>
          <span className={s.label}>Порядок</span>
          <select
            className={s.select}
            value={sortDir}
            onChange={(e) => setSortDir(e.target.value === 'asc' ? 'asc' : 'desc')}
          >
            <option value="desc">По убыванию</option>
            <option value="asc">По возрастанию</option>
          </select>
        </label>

        <label className={s.field}>
          <span className={s.label}>Лимит треков</span>
          <input
            className={s.input}
            type="number"
            min={1}
            max={5000}
            value={limit}
            placeholder="Без лимита"
            onChange={(e) => setLimit(e.target.value)}
          />
        </label>
      </div>

      {error && <p className={s.error}>{error}</p>}

      <div className={s.actions}>
        <Button onClick={close}>Отмена</Button>
        <Button variant="primary" type="submit">
          {editing ? 'Сохранить' : 'Создать'}
        </Button>
      </div>
    </form>
  )
}
