'use strict';
import { apply, update_tree } from 'steer_ui.apply';
import { api, catalogue_ids } from 'steer_ui.read';

const hash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const rev = 'yaml:' + hash;
const raw = '{"version":2,"owner_extension":1.1234567890123456789,"outputs":{},"rules":[{"name":"One","to":"sites","out":"wan","dns":{"url":"https://dns.example/a?secret=x","private":12345678901234567890},"extra":"keep"},{"name":"Two","to":"all","out":"wan"}]}';
const catalog = [{ id:'known', file:'source/domains.lst', kind:'Домены' }];
function fixture(flags) {
    const events = [], state = { spec: raw, pending: !!flags.pending, rev: hash, coexist: false };
    const note = x => push(events,x);
    const p = {
        core: () => true,
        sources: () => ['yaml'], hash: () => state.rev,
        source: () => ({ code:0, text:raw }), convert: () => ({ code:0, text:raw }),
        packages: () => ({ opkg: state.coexist ? 'Package: splify2\nStatus: install ok installed\n' : 'Package: rpcd\nStatus: install ok installed\n' }),
        objects: () => ['network.device'], residue: () => false, catalog: () => catalog,
        hosts: () => [{ id:'host_example', mac:'00:11:22:33:44:55', name:'Phone' }],
        ctl: cmd => ({ code:0, text:sprintf('%J',{ v:1, cmd, code:0, stdout:'', spec_path: flags.custom ? '/tmp/other.yaml' : '/etc/steer/spec.yaml' }) })
    };
    const w = {
        lock: () => { note('lock'); return { close: () => note('unlock') }; },
        pending: () => state.pending, stage: () => '/etc/steer/.steer-ui.abcdABCD', original: () => state.spec,
        lookup: path => path == 'source/domains.lst' ? 'lists/' + path : null,
        write: (dir, body, original) => { note('write'); state.candidate = body; state.backup = original; return true; },
        materialize: (dir, files) => { note('files'); state.files = files; return true; },
        ctl: cmd => {
            note(cmd);
            if (cmd == 'check') {
                if (flags.race) state.rev = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
                if (flags.splifyAfterCheck) state.coexist = true;
                return { v:1, cmd, code:flags.check ? 2 : 0 };
            }
            if (flags.lost) return null;
            return { v:1, cmd, code: flags.reject ? 1 : 0, saved: !flags.reject, applied: !flags.reject && !flags.disabled };
        },
        publish: () => { note('publish'); state.spec = state.candidate; state.pending = true; if (flags.splifyAfterPublish) state.coexist = true; return true; },
        live_matches: () => state.spec == state.candidate,
        restore: () => { note('restore'); state.spec = state.backup; return true; },
        finish: () => { note('finish'); state.pending = false; return true; },
        clean: (dir, keep) => note(keep ? 'keep_files' : 'clean')
    };
    state.coexist = !!flags.splify;
    return { p,w,state,events };
}
const ops = [
    {op:'enable', id:0, enabled:false},
    {op:'set', id:0, set:{ family:6 }, dnsPatch:{set:{fragment:true},unset:[]} },
    {op:'remove', id:1},
    {op:'add_list', id:'local', kind:'manual', text:'example.org\n192.0.2.0/24'},
    {op:'add_list', id:'local_2', kind:'manual', text:'example.net'},
    {op:'add_list', id:'catalogue', kind:'catalog', catalog:'known'},
    {op:'add_client', id:'host_example', device:'host_example'},
    {op:'add', id:-1, set:{to:['local','local_2','catalogue'],out:'wan',for:'host_example'}},
    {op:'reorder', order:[-1,0]}
];
function check(condition, message) { if (!condition) die(message); }
function trial(flags, expected, steps, authorized, arg) {
    const f = fixture(flags);
    const result = apply(f.p,f.w,arg ?? {draft_ops:ops,rev},authorized ?? true);
    check((result.code ?? 'ok') == expected, sprintf('%J', result));
    check(join(' ',f.events) == steps, sprintf('%J',f.events));
    return { ...f, result };
}
const good = trial({}, 'ok', 'lock write files check publish apply finish keep_files unlock');
check(good.result.saved && good.result.applied && !good.state.pending, 'success');
const result = json(good.state.spec);
check(length(result.rules)==2 && result.rules[0].to[1]=='local_2' && result.rules[1].enabled===false && result.rules[1].family===6, 'set/add/remove/reorder/enable');
check(result.rules[1].extra=='keep' && result.rules[1].dns.fragment && result.rules[1].dns.url=='https://dns.example/a?secret=x', 'field and DNS preservation');
check(index(good.state.spec,'1.1234567890123456789')>=0 && index(good.state.spec,'12345678901234567890')>=0, 'numeric token preservation');
check(good.state.files['local-prefixes.lst']=='192.0.2.0/24\n' && good.state.files['local_2-domains.lst']=='example.net\n', 'independent manual files');
check(result.lists.catalogue.domains_file[0]=='lists/source/domains.lst' && result.clients.host_example.mac[0]=='00:11:22:33:44:55', 'known sources only');
trial({}, 'auth', '', false);
trial({splify:true}, 'readonly', '');
trial({pending:true}, 'unknown', 'lock unlock');
trial({custom:true}, 'daemon', 'lock unlock');
trial({}, 'stale', 'lock unlock', true, {rev:'yaml:' + 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',draft_ops:ops});
trial({race:true}, 'stale', 'lock write files check clean unlock');
trial({splifyAfterCheck:true}, 'readonly', 'lock write files check clean unlock');
const late = trial({splifyAfterPublish:true}, 'unknown', 'lock write files check publish unlock');
check(late.state.pending && late.state.backup==raw, 'late coexist marker');
const failed = trial({check:true}, 'check', 'lock write files check clean unlock');
check(failed.state.spec==raw && !failed.state.pending, 'check does not modify live spec');
const rejected = trial({reject:true}, 'rejected', 'lock write files check publish apply restore finish clean unlock');
check(rejected.state.spec==raw && !rejected.state.pending, 'explicit rejection rolls back');
const unknown = trial({lost:true}, 'unknown', 'lock write files check publish apply unlock');
check(unknown.state.spec!=raw && unknown.state.pending, 'ambiguous outcome retains files and marker');
const off = trial({disabled:true}, 'ok', 'lock write files check publish apply finish keep_files unlock');
check(off.result.saved && !off.result.applied,'saved, but daemon disabled');
const same = trial({}, 'ok', 'lock clean unlock', true, {rev,draft_ops:[{op:'reorder',order:[0,1]}]});
check(same.result.unchanged, 'no-op');
trial({}, 'invalid_ops', 'lock clean unlock', true, {rev,draft_ops:[{op:'set',id:0,set:{extension:'overwrite'}}]});
trial({}, 'list_missing', 'lock clean unlock', true, {rev,draft_ops:[{op:'add_list',id:'missing',kind:'catalog',catalog:'not-local'}]});
const p = fixture({}).p;
check(api(p).spec_get({}).editable, 'source is editable');
p.source = () => ({ code:1 });
check(api(p).spec_get({}).editable === false, 'convert is read-only');
const known = [{ id:'known-srs',file:'itdoginfo/domains/discord.srs.lst',source:'itdoginfo/allow-domains' }];
check(catalogue_ids({srs:'lists/itdoginfo/domains/discord.srs'},known)[0]=='known-srs','installed SRS mapping');
check(catalogue_ids({url:'https://raw.githubusercontent.com/itdoginfo/allow-domains/main/itdoginfo/domains/discord.srs?secret=a'},known)[0]=='known-srs','publisher URL mapping');
check(!length(catalogue_ids({url:'https://unknown.example/itdoginfo/domains/discord.srs'},known)),'unrecognised URL');
printf('ucode apply: source, exact patch, denial, conflicts, rollback and uncertainty OK\n');
const dnsraw='{"version":2,"dns":{"vendor":true,"cache_ttl":{"private":3,"max":99},"upstreams":{"known":{"url":"https://dns.example/secret","extra":74}}}}';
const changedDns=json(update_tree(dnsraw,[{op:'dns_ttl',set:{min:7},unset:[]},{op:'dns_server',id:'known',set:{fragment:true},unset:[]},{op:'dns_settings',set:{other:'known'},unset:[]}],{},{}).body).dns;
check(changedDns.cache_ttl.private===3 && changedDns.cache_ttl.max===99 && changedDns.vendor && changedDns.upstreams.known.extra===74 && changedDns.upstreams.known.url==='https://dns.example/secret' && changedDns.other==='known','pointwise DNS patch');
const downloadable=fixture({});downloadable.p.catalog=()=>[{id:'missing',file:'provider/domains/a.srs',manifestFile:'provider/domains/a.srs.lst',url:'https://example.test/a.srs',format:'srs',kind:'Домены'}];
let fetched=0;downloadable.w.fetch_list=(dir,item,seconds)=>{fetched++;return item.id=='missing'&&seconds>0};
const dlOps=[{op:'add_list',id:'a',kind:'catalog',catalog:'missing'}];
check(apply(downloadable.p,downloadable.w,{rev,draft_ops:dlOps},true).saved && fetched===1 && json(downloadable.state.spec).lists.a.srs[0]=='lists/provider/domains/a.srs','fetch missing known list on apply');
downloadable.w.lookup=path=>path=='provider/domains/a.srs.lst'?'lists/'+path:null;
check(json(update_tree(raw,dlOps,downloadable.p,downloadable.w,'test').body).lists.a.domains_file[0]=='lists/provider/domains/a.srs.lst','extracted list is text, never raw SRS');
