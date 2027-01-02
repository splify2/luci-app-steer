import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from '../icons'
import { addFile, canWrite, edit, setFlash, useStore } from '../store'
import { rpc, errText } from '../rpc'
import { Block, Btn, Field, Group, Modal, Row, Seg, Spin, Switch } from '../ui/kit'
import { Select } from '../ui/Select'
import { qrSvg } from '../ui/qr'
import {
  I1_ICLOUD, I1_QUIC, I1_QUIC2, I1_SIP_CALL, I2_SIP_CALL, MASK_DOMAINS,
  generateDnsI1, generateQuicI1, generateSipI1, generateStunI1,
} from '../quicI1'
import {
  AWG30_PARAMETERS, AWG_JUNK_PRESETS, AWG_PROTOCOLS,
  WARP_DNS_PRESETS, WARP_ENDPOINTS,
  awgProtocolLabel, buildSteerAwgConf, buildWarpConfig, randomAwg30Ranges, randomWarpEndpoint,
  type Awg30Key, type AwgProtocol, type WarpFormat, type WarpI1Mode,
} from '../warpGen'

import { WARP_GEN_OUT, ZM_GROUP, syncWarpGroup } from './WarpZm'

const GEN_OUT = WARP_GEN_OUT
const GEN_CONF = `awg/${GEN_OUT}.conf`

type Keys = { priv: string; peer: string; v4: string; v6: string; source?: string }

const I1_MODES: { v: WarpI1Mode; label: string }[] = [
  { v: 'quic', label: 'QUIC' },
  { v: 'quic2', label: 'QUIC v2' },
  { v: 'dns', label: 'DNS' },
  { v: 'stun', label: 'STUN' },
  { v: 'sip', label: 'SIP' },
  { v: 'sip_invite', label: 'SIP INVITE (I1+I2)' },
  { v: 'icloud', label: 'iCloud' },
  { v: 'sni', label: 'QUIC SNI' },
]

export function WarpGen({ bestEndpoint, pickedEndpoint }: { bestEndpoint?: string; pickedEndpoint?: string }) {
  const st = useStore()
  const w = canWrite()
  const [keys, setKeys] = useState<Keys>({ priv: '', peer: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=', v4: '172.16.0.2', v6: '' })
  const [genBusy, setGenBusy] = useState(false)
  const [err, setErr] = useState('')
  const [format, setFormat] = useState<WarpFormat>('awg')
  const [epMode, setEpMode] = useState<string>(bestEndpoint ? 'best' : 'default')
  const [customEp, setCustomEp] = useState('162.159.195.1:500')
  const [protocols, setProtocols] = useState<AwgProtocol[]>(['awg10', 'awg20'])
  const [ipv6, setIpv6] = useState(true)
  const [mtu, setMtu] = useState('1280')
  const [keepaliveOn, setKeepaliveOn] = useState(true)
  const [keepalive, setKeepalive] = useState('25')
  const [dnsPreset, setDnsPreset] = useState('cf')
  const [customDns, setCustomDns] = useState('1.1.1.1, 1.0.0.1')
  const [allowedIPs, setAllowedIPs] = useState('')
  const [jc, setJc] = useState('16')
  const [jmin, setJmin] = useState('40')
  const [jmax, setJmax] = useState('70')
  const [s1, setS1] = useState('0')
  const [s2, setS2] = useState('0')
  const [s3, setS3] = useState<number | undefined>(undefined)
  const [s4, setS4] = useState<number | undefined>(undefined)
  const [h1, setH1] = useState('1')
  const [h2, setH2] = useState('2')
  const [h3, setH3] = useState('3')
  const [h4, setH4] = useState('4')
  const [i1Mode, setI1Mode] = useState<WarpI1Mode>('quic')
  const [sniDomain, setSniDomain] = useState('www.apple.com')
  const [i1, setI1] = useState(I1_QUIC)
  const [i2, setI2] = useState('')
  const [i1Busy, setI1Busy] = useState(false)
  const [ranges, setRanges] = useState<Partial<Record<Awg30Key, string>>>({})
  const [randomTrailers, setRandomTrailers] = useState(true)
  const [disableCookies, setDisableCookies] = useState(true)
  const [copied, setCopied] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const copyTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  useEffect(() => {
    if (pickedEndpoint) { setEpMode('custom'); setCustomEp(pickedEndpoint) }
  }, [pickedEndpoint])

  useEffect(() => {
    if (bestEndpoint && epMode === 'default') setEpMode('best')
  }, [bestEndpoint])

  const rebuildI1 = async (mode: WarpI1Mode, domain: string) => {
    setErr(''); setI2(''); setS3(undefined); setS4(undefined)
    if (mode === 'quic') { setI1(I1_QUIC); return }
    if (mode === 'quic2') { setI1(I1_QUIC2); return }
    if (mode === 'icloud') { setI1(I1_ICLOUD); return }
    if (mode === 'stun') { setI1(generateStunI1()); return }
    if (mode === 'dns') {
      try { setI1(generateDnsI1(domain)) } catch (e) { setErr(errText(e)) }
      return
    }
    if (mode === 'sip') { setI1(generateSipI1(domain)); return }
    if (mode === 'sip_invite') {
      setI1(I1_SIP_CALL); setI2(I2_SIP_CALL); setS3(0); setS4(0)
      return
    }
    setI1Busy(true)
    try { setI1(await generateQuicI1(domain)) } catch (e) { setErr(errText(e)) } finally { setI1Busy(false) }
  }

  const toggleProto = (id: AwgProtocol) => {
    setProtocols((cur) => cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id])
  }

  const genKeys = async () => {
    setGenBusy(true); setErr('')
    try {
      const r = await rpc.warpZmGenKey()
      setKeys({ priv: r.priv, peer: r.peer, v4: r.v4, v6: r.v6, source: r.source })
      setFlash(`Ключи WARP получены (${r.source || 'Cloudflare'})`)
    } catch (e) { setErr(errText(e)) }
    setGenBusy(false)
  }

  const endpoint = epMode === 'best' && bestEndpoint ? bestEndpoint
    : epMode === 'custom' ? customEp
    : WARP_ENDPOINTS.find((x) => x.id === epMode)?.value ?? '162.159.195.1:500'

  const dns = dnsPreset === 'custom' ? customDns
    : (() => {
      const p = WARP_DNS_PRESETS.find((x) => x.id === dnsPreset)
      if (!p) return ''
      return [p.v4, ipv6 ? p.v6 : ''].filter(Boolean).join(', ')
    })()

  const opts = useMemo(() => ({
    format,
    privateKey: keys.priv,
    publicKey: keys.peer,
    v4: keys.v4,
    v6: keys.v6,
    endpoint,
    allowedIPs,
    dns,
    ipv6,
    mtu: Number(mtu) || 1280,
    keepalive: keepaliveOn ? (Number(keepalive) || 25) : undefined,
    protocols,
    jc: Number(jc), jmin: Number(jmin), jmax: Number(jmax),
    s1: Number(s1) || 0, s2: Number(s2) || 0,
    ...(s3 !== undefined ? { s3 } : {}),
    ...(s4 !== undefined ? { s4 } : {}),
    h1: Number(h1) || 1, h2: Number(h2) || 2, h3: Number(h3) || 3, h4: Number(h4) || 4,
    i1,
    ...(i2 ? { i2 } : {}),
    sniDomain: i1Mode === 'sni' ? sniDomain : undefined,
    ranges,
    randomTrailers,
    disableCookies,
  }), [format, keys, endpoint, allowedIPs, dns, ipv6, mtu, keepaliveOn, keepalive, protocols, jc, jmin, jmax, s1, s2, s3, s4, h1, h2, h3, h4, i1, i2, i1Mode, sniDomain, ranges, randomTrailers, disableCookies])

  const built = useMemo(() => {
    if (!keys.priv.trim()) return null
    try { return { ok: true as const, ...buildWarpConfig(opts) } } catch (e) { return { ok: false as const, error: errText(e) } }
  }, [opts, keys.priv])

  const copyText = async (text: string) => {
    let ok = false
    try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); ok = true } } catch { ok = false }
    if (!ok) {
      try {
        const ta = document.createElement('textarea')
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'
        document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove()
      } catch { ok = false }
    }
    if (ok) {
      setCopied(true); window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 2000)
    } else setFlash('Не удалось скопировать конфиг', 'bad')
  }

  const download = (text: string, filename: string) => {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = filename; a.click()
    URL.revokeObjectURL(url)
  }

  const addToSteer = () => {
    if (!built?.ok) return
    const conf = buildSteerAwgConf({ ...opts, format: 'awg' })
    addFile({ path: GEN_CONF, text: conf })
    edit((d) => { d.outputs ??= {}; d.outputs[GEN_OUT] = { kind: 'awg', conf: GEN_CONF }; syncWarpGroup(d) })
    setFlash(`Профиль «${GEN_OUT}» добавлен в группу «${ZM_GROUP}»`)
  }

  const qr = useMemo(() => {
    if (!qrOpen || !built?.ok) return null
    try { return { ok: true as const, svg: qrSvg(built.text) } } catch (e) { return { ok: false as const, error: errText(e) } }
  }, [qrOpen, built])

  const hasOut = !!st.draft?.outputs?.[GEN_OUT]

  return (
    <Block
      title="Генератор конфигов WARP"
      note={`${awgProtocolLabel(protocols)} · форматы AmneziaWG/WG, Clash/Mihomo, WireSock`}
    >
      <div class="sr-stack">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Btn kind="primary" disabled={!w || genBusy} onClick={() => void genKeys()}>
            {genBusy ? <Spin /> : <Icon name="refresh" size={16} />}
            {keys.priv ? 'Новые ключи на роутере' : 'Сгенерировать ключи на роутере'}
          </Btn>
          {keys.priv && (
            <span class="sr-small sr-muted">
              Ключи готовы{keys.v4 ? ` · ${keys.v4}` : ''}{keys.source ? ` · ${keys.source}` : ''}
            </span>
          )}
        </div>

        <details class="sr-details">
          <summary><Icon name="chevron" size={14} />Свои ключи и адреса</summary>
          <div class="sr-form" style={{ marginTop: 8 }}>
            <div class="sr-grid-2">
              <Field label="PrivateKey">
                <input class="sr-mono" type="password" autoComplete="new-password" spellcheck={false} value={keys.priv}
                  placeholder="base64 X25519" onInput={(e) => setKeys({ ...keys, priv: e.currentTarget.value.trim() })} />
              </Field>
              <Field label="PublicKey (peer)">
                <input class="sr-mono" spellcheck={false} value={keys.peer}
                  onInput={(e) => setKeys({ ...keys, peer: e.currentTarget.value.trim() })} />
              </Field>
              <Field label="IPv4 адрес"><input class="sr-mono" value={keys.v4} onInput={(e) => setKeys({ ...keys, v4: e.currentTarget.value.trim() })} /></Field>
              <Field label="IPv6 адрес"><input class="sr-mono" value={keys.v6} placeholder="2606:4700:110::2" onInput={(e) => setKeys({ ...keys, v6: e.currentTarget.value.trim() })} /></Field>
            </div>
          </div>
        </details>

        <div class="sr-grid-2">
          <Group label="Формат">
            <Seg full value={format} onChange={setFormat} options={[
              { v: 'awg', label: 'AWG / WG' },
              { v: 'clash', label: 'Clash' },
              { v: 'wiresock', label: 'WireSock' },
            ]} />
          </Group>
          <Group label="Точка входа">
            <div style={{ display: 'flex', gap: 6 }}>
              <Select aria-label="Точка входа" value={epMode} onChange={(e) => setEpMode(e.currentTarget.value)}>
                {bestEndpoint && <option value="best">Лучшая с роутера ({bestEndpoint})</option>}
                {WARP_ENDPOINTS.map((ep) => <option key={ep.id} value={ep.id}>{ep.label}</option>)}
                <option value="custom">Свой адрес</option>
              </Select>
              <Btn sm icon="refresh" title="Случайная точка из пулов Cloudflare" aria-label="Случайная точка входа" onClick={() => { setEpMode('custom'); setCustomEp(randomWarpEndpoint()) }} />
            </div>
            {epMode === 'custom' && (
              <input class="sr-mono" style={{ marginTop: 6 }} value={customEp} placeholder="188.114.97.1:4500"
                onInput={(e) => setCustomEp(e.currentTarget.value)} />
            )}
          </Group>
        </div>

        <Group label="Слои обфускации AmneziaWG" hint="Можно комбинировать любые версии; без выбранных слоёв — обычный WireGuard">
          <div class="sr-warp-layers" role="group" aria-label="Версии AmneziaWG">
            {AWG_PROTOCOLS.map((p) => {
              const on = protocols.includes(p.id)
              return (
                <button key={p.id} type="button" aria-pressed={on} title={p.hint}
                  class={`sr-cat-chip${on ? ' is-on' : ''}`} onClick={() => toggleProto(p.id)}>
                  {p.label}
                </button>
              )
            })}
          </div>
        </Group>

        <details class="sr-details">
          <summary><Icon name="chevron" size={14} />Сеть, DNS и Keepalive</summary>
          <div class="sr-form" style={{ marginTop: 8 }}>
            <div class="sr-grid-2">
              <Field label="MTU" hint={ipv6 ? '1280–9000 (с IPv6)' : '576–9000'}>
                <input class="sr-mono" inputMode="numeric" value={mtu} onInput={(e) => setMtu(e.currentTarget.value.replace(/\D/g, ''))} />
              </Field>
              <Field label="DNS">
                <Select aria-label="DNS" value={dnsPreset} onChange={(e) => setDnsPreset(e.currentTarget.value)}>
                  {WARP_DNS_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  <option value="custom">Свой</option>
                </Select>
              </Field>
            </div>
            {dnsPreset === 'custom' && (
              <Field label="Свои DNS-серверы">
                <input class="sr-mono" value={customDns} placeholder="1.1.1.1, 1.0.0.1" onInput={(e) => setCustomDns(e.currentTarget.value)} />
              </Field>
            )}
            <Row label="IPv6 внутри туннеля"><Switch label="IPv6" on={ipv6} onChange={setIpv6} /></Row>
            <Row label="PersistentKeepalive" hint="Поддерживает NAT-сессию открытой">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {keepaliveOn && <input class="sr-mono" style={{ width: 72 }} aria-label="Keepalive, сек" inputMode="numeric" value={keepalive} onInput={(e) => setKeepalive(e.currentTarget.value.replace(/\D/g, ''))} />}
                <Switch label="PersistentKeepalive" on={keepaliveOn} onChange={setKeepaliveOn} />
              </div>
            </Row>
            <Field label="AllowedIPs" hint="Пусто — весь трафик (0.0.0.0/0 и ::/0 при IPv6)">
              <input class="sr-mono" value={allowedIPs} placeholder={ipv6 ? '0.0.0.0/0, ::/0' : '0.0.0.0/0'} onInput={(e) => setAllowedIPs(e.currentTarget.value)} />
            </Field>
          </div>
        </details>

        {protocols.includes('awg10') && (
          <details class="sr-details">
            <summary><Icon name="chevron" size={14} />AWG 1.0 — шумовые пакеты и заголовки</summary>
            <div class="sr-form" style={{ marginTop: 8 }}>
              <div class="sr-warp-layers" role="group" aria-label="Пресеты шумовых пакетов">
                {(Object.keys(AWG_JUNK_PRESETS) as (keyof typeof AWG_JUNK_PRESETS)[]).map((k) => {
                  const pr = AWG_JUNK_PRESETS[k]
                  return (
                    <Btn key={k} sm onClick={() => { setJc(String(pr.jc)); setJmin(String(pr.jmin)); setJmax(String(pr.jmax)) }}>
                      {pr.label}
                    </Btn>
                  )
                })}
              </div>
              <div class="sr-grid-2">
                <Field label="Jc"><input class="sr-mono" inputMode="numeric" value={jc} onInput={(e) => setJc(e.currentTarget.value.replace(/\D/g, ''))} /></Field>
                <Field label="Jmin"><input class="sr-mono" inputMode="numeric" value={jmin} onInput={(e) => setJmin(e.currentTarget.value.replace(/\D/g, ''))} /></Field>
                <Field label="Jmax"><input class="sr-mono" inputMode="numeric" value={jmax} onInput={(e) => setJmax(e.currentTarget.value.replace(/\D/g, ''))} /></Field>
                <Field label="S1 / S2">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input class="sr-mono" aria-label="S1" inputMode="numeric" value={s1} onInput={(e) => setS1(e.currentTarget.value.replace(/\D/g, ''))} />
                    <input class="sr-mono" aria-label="S2" inputMode="numeric" value={s2} onInput={(e) => setS2(e.currentTarget.value.replace(/\D/g, ''))} />
                  </div>
                </Field>
                <Field label="H1 / H2">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input class="sr-mono" aria-label="H1" inputMode="numeric" value={h1} onInput={(e) => setH1(e.currentTarget.value.replace(/\D/g, ''))} />
                    <input class="sr-mono" aria-label="H2" inputMode="numeric" value={h2} onInput={(e) => setH2(e.currentTarget.value.replace(/\D/g, ''))} />
                  </div>
                </Field>
                <Field label="H3 / H4">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input class="sr-mono" aria-label="H3" inputMode="numeric" value={h3} onInput={(e) => setH3(e.currentTarget.value.replace(/\D/g, ''))} />
                    <input class="sr-mono" aria-label="H4" inputMode="numeric" value={h4} onInput={(e) => setH4(e.currentTarget.value.replace(/\D/g, ''))} />
                  </div>
                </Field>
              </div>
            </div>
          </details>
        )}

        {protocols.includes('awg20') && (
          <details class="sr-details">
            <summary><Icon name="chevron" size={14} />AWG 2.0 — маска первого пакета (I1)</summary>
            <div class="sr-form" style={{ marginTop: 8 }}>
              <Group label="Тип маски">
                <div class="sr-warp-layers">
                  {I1_MODES.map((m) => (
                    <button key={m.v} type="button" aria-pressed={i1Mode === m.v}
                      onClick={() => { setI1Mode(m.v); void rebuildI1(m.v, sniDomain) }}>
                      {m.label}
                    </button>
                  ))}
                </div>
              </Group>
              {(i1Mode === 'sni' || i1Mode === 'dns' || i1Mode === 'sip') && (
                <Field label="Домен для маскировки" hint="Для WireSock подставляется в Id напрямую; для AWG генерируется пакет I1">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input class="sr-mono" value={sniDomain} placeholder="www.apple.com" onInput={(e) => setSniDomain(e.currentTarget.value)} />
                    <Btn sm disabled={i1Busy} onClick={() => void rebuildI1(i1Mode, sniDomain)}>{i1Busy ? <Spin /> : 'Пересобрать'}</Btn>
                  </div>
                  <div class="sr-warp-layers" style={{ marginTop: 6 }}>
                    {MASK_DOMAINS.map((d) => (
                      <button key={d} type="button" aria-pressed={sniDomain === d}
                        onClick={() => { setSniDomain(d); void rebuildI1(i1Mode, d) }}>
                        {d}
                      </button>
                    ))}
                  </div>
                </Field>
              )}
              <Field label="I1">
                <textarea class="sr-mono" rows={2} spellcheck={false} value={i1} onInput={(e) => setI1(e.currentTarget.value)} />
              </Field>
            </div>
          </details>
        )}

        {protocols.includes('awg30') && (
          <details class="sr-details">
            <summary><Icon name="chevron" size={14} />AWG 3.0 — таймеры и padding</summary>
            <div class="sr-form" style={{ marginTop: 8 }}>
              <div class="sr-grid-2">
                {AWG30_PARAMETERS.map((p) => (
                  <Field key={p.key} label={p.name}>
                    <input class="sr-mono" value={ranges[p.key] ?? ''} placeholder={p.def}
                      onInput={(e) => setRanges({ ...ranges, [p.key]: e.currentTarget.value })} />
                  </Field>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Btn sm onClick={() => setRanges(randomAwg30Ranges())}>Случайно</Btn>
                <Btn sm kind="ghost" onClick={() => setRanges({})}>Сбросить</Btn>
              </div>
            </div>
          </details>
        )}

        {protocols.includes('awg31') && (
          <details class="sr-details">
            <summary><Icon name="chevron" size={14} />AWG 3.1 — дополнительные опции</summary>
            <div style={{ marginTop: 8 }}>
              <Row label="RandomTrailers"><Switch label="RandomTrailers" on={randomTrailers} onChange={setRandomTrailers} /></Row>
              <Row label="DisableCookies"><Switch label="DisableCookies" on={disableCookies} onChange={setDisableCookies} /></Row>
            </div>
          </details>
        )}

        {err && <div class="sr-callout bad" role="alert">{err}</div>}
        {built && !built.ok && <div class="sr-callout bad" role="alert">{built.error}</div>}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Btn kind="primary" disabled={!w || !built?.ok} onClick={addToSteer}>
            {hasOut ? `Обновить «${GEN_OUT}» в Steer` : `Добавить «${GEN_OUT}» в Steer`}
          </Btn>
          <Btn disabled={!built?.ok} icon="upload" onClick={() => built?.ok && download(built.text, built.filename)}>
            Скачать
          </Btn>
          <Btn disabled={!built?.ok} icon={copied ? 'check' : 'copy'} onClick={() => built?.ok && void copyText(built.text)}>
            {copied ? 'Скопировано' : 'Копировать'}
          </Btn>
          <Btn disabled={!built?.ok} onClick={() => setQrOpen(true)}>QR-код</Btn>
        </div>

        {built?.ok && (
          <details class="sr-details">
            <summary><Icon name="chevron" size={14} />Предпросмотр ({built.filename})</summary>
            <pre class="sr-mono sr-warp-gen-pre">{built.text}</pre>
          </details>
        )}

        <p class="sr-small sr-muted">
          Параметры AWG 1.0–3.1, форматы Clash/WireSock и QUIC SNI — по мотивам{' '}
          <a href="https://github.com/nellimonix/warp-config-generator-vercel" target="_blank" rel="noopener noreferrer">warp-config-generator-vercel</a> (MIT);
          DNS/STUN/SIP маски и сканер — <a href="https://github.com/vernette/warpscout" target="_blank" rel="noopener noreferrer">warpscout</a> (MIT).
        </p>
      </div>

      {qrOpen && (
        <Modal title="QR-код конфига WARP" onClose={() => setQrOpen(false)}>
          {qr?.ok ? (
            <div style={{ display: 'grid', justifyItems: 'center', gap: 12 }}>
              <div style={{ width: 260, height: 260, borderRadius: 8, overflow: 'hidden', background: '#fff' }}
                role="img" aria-label="QR-код конфига WARP" dangerouslySetInnerHTML={{ __html: qr.svg }} />
              <p class="sr-small sr-muted">Если сканер не читает длинный конфиг, уберите слой AWG 2.0 (I1) или скачайте файл.</p>
            </div>
          ) : (
            <p class="sr-small sr-callout bad">{qr?.error ?? 'Конфиг слишком длинный для QR-кода — скачайте файл или уберите маску I1.'}</p>
          )}
        </Modal>
      )}
    </Block>
  )
}
