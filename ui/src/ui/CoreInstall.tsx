import { useEffect, useState } from 'preact/hooks'
import { rpc, errText } from '../rpc'
import { load } from '../store'
import { Btn } from './kit'
import { jobTick, startTask, taskFor, useJobPoll } from './tasks'


/** Ядра нет: одна кнопка по центру — ставит только пакет steer-core из ветки dist. */
export function CoreInstall() {
  const [latest, setLatest] = useState<string | undefined>()
  const [arch, setArch] = useState('')
  const [access, setAccess] = useState(true)
  const [job, setJob] = useState<string | null>(null)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    rpc.coreStatus().then((s) => { setLatest(s.latest); setArch(s.arch ?? ''); if (s.job?.state === 'running') setJob(s.job.id) }, () => {})
    rpc.coreAccess().then((r) => setAccess(r.access === true), () => {})
  }, [])
  useJobPoll(job, 1200, (r) => {
    jobTick(taskFor(job!, 'Установка steer'), r, 'Steer установлен')
    if (r.state === 'running') { setProgress(r.log_tail || 'Устанавливаю…'); return }
    if (r.state === 'failed') { setError(r.message || 'Не удалось установить steer.'); setProgress(''); setJob(null); return }
    setProgress('Steer установлен.'); setJob(null); void load()
  }, (e) => { taskFor(job!, 'Установка steer').fail(errText(e)); setError(errText(e)); setProgress(''); setJob(null) })
  const start = async () => {
    setError(''); setProgress('Скачиваю пакет…')
    try { const r = await rpc.coreInstall(); taskFor(r.job, 'Установка steer', 'Скачиваю пакет…'); setJob(r.job) } catch (e) { startTask('Установка steer').fail(errText(e)); setError(errText(e)); setProgress('') }
  }
  const busy = !!job || !!progress && !error && progress !== 'Steer установлен.'
  return (
    <div class="sr-install">
      <h2>Steer не установлен</h2>
      <p>Панель управляет ядром steer — его нужно поставить на роутер. Установится только пакет steer-core{latest ? ` ${latest}` : ''}{arch ? ` для ${arch}` : ''}; протоколы уже внутри.</p>
      <Btn kind="primary" disabled={busy || !access} onClick={() => void start()}>{busy ? 'Устанавливаю…' : 'Установить steer'}</Btn>
      {!access && <p class="sr-small sr-sec">Нужен вход в LuCI с правом записи.</p>}
      {progress && !error && <p class="sr-small sr-sec sr-mono">{progress}</p>}
      {error && <p class="sr-state bad">{error}</p>}
    </div>
  )
}
