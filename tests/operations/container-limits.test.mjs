// Resolve the actual service settings including Compose merge rules. This test
// needs the Compose CLI only. No running stack, Docker daemon or .env is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const placeholders = [
  'CUBEJS_API_SECRET', 'POSTGRES_PASSWORD', 'CUBE_READER_PASSWORD', 'APP_DB_PASSWORD',
  'CUBEBI_INTERNAL_TOKEN', 'CUBEBI_SESSION_KEY', 'KEYCLOAK_DIRECTORY_CLIENT_SECRET',
  'KEYCLOAK_PLATFORM_CLIENT_SECRET', 'KEYCLOAK_DB_PASSWORD', 'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD',
  'KEYCLOAK_ADMIN_PASSWORD', 'CUBEBI_FIRST_ADMIN_PASSWORD',
];

function configuration(overlays, settings = {}) {
  const files = ['docker-compose.yml', ...overlays.map(name => 'docker-compose.' + name + '.yml')];
  const config = execFileSync('docker', [
    'compose', '--env-file', '/dev/null', ...files.flatMap(file => ['-f', file]), 'config', '--format', 'json',
  ], {
    cwd: root, encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      ...settings,
      DOCKER_HOST: 'unix:///nonexistent/cubebi-config-test.sock',
      ...Object.fromEntries(placeholders.map(key => [key, 'synthetic'])),
    },
  });
  return JSON.parse(config);
}

function services(overlays) {
  return configuration(overlays).services;
}

function check(service, name) {
  assert.ok(service, name);
  assert.equal(service.read_only, true, name);
  assert.notEqual(service.privileged, true, name);
  assert.deepEqual(service.cap_drop, ['ALL'], name);
  assert.deepEqual(service.cap_add ?? [], [], name);
  assert.ok(service.security_opt?.some(option => /^no-new-privileges[:=]true$/.test(option)), name);
  for (const key of ['cpus', 'mem_limit', 'pids_limit']) {
    const value = Number(service[key]);
    assert.ok(Number.isFinite(value) && value > 0, name + ' must bound ' + key);
  }
}

test('the platform, proxy and setup containers have read-only roots, no capabilities and bounded resources', () => {
  const base = services([]);
  for (const name of ['platform', 'proxy', 'migrate', 'db-setup', 'realm']) check(base[name], name);
});

const coreServices = ['db', 'cube', 'cube-refresh', 'cubestore', 'keycloak'];

test('database, Cube and Keycloak containers run as nonroot with the same limits', () => {
  const base = services([]);
  for (const name of coreServices) {
    const service = base[name];
    check(service, name);
    assert.match(service.user ?? '', /^[1-9]\d*(?::[1-9]\d*)?$/, name + ' must specify a nonroot UID or UID:GID');
    assert.notEqual(service.network_mode, 'host', name);
    assert.ok(!Object.hasOwn(service.networks ?? {}, 'host'), name);
    assert.deepEqual(service.devices ?? [], [], name);
    assert.deepEqual(service.device_cgroup_rules ?? [], [], name);
    assert.deepEqual(service.gpus ?? [], [], name);
    assert.deepEqual(service.deploy?.resources?.reservations?.devices ?? [], [], name);
  }
});

test('Cube Store runs selects in process and bounds the event loop on high-core hosts', () => {
  const store = services([]).cubestore;
  assert.equal(store.environment.CUBESTORE_SELECT_WORKERS, '0');
  assert.equal(store.environment.CUBESTORE_EVENT_LOOP_WORKER_THREADS, String(store.cpus));
});

test('Postgres and Cube Store retain writable named data volumes', () => {
  const base = services([]);
  for (const [name, source, target] of [
    ['db', 'cubebi-pgdata', '/var/lib/postgresql/data'],
    ['cubestore', 'cubebi-cubestore', '/cube/data'],
  ]) {
    const mount = base[name].volumes?.find(volume => volume.target === target);
    assert.equal(mount?.type, 'volume', name);
    assert.equal(mount.source, source, name);
    assert.notEqual(mount.read_only, true, name);
  }
});

test('only the read-only database init directory is mounted from the host', () => {
  const base = services([]);
  const init = fileURLToPath(new URL('db/init', root));
  for (const name of coreServices) {
    const binds = (base[name].volumes ?? [])
      .filter(volume => volume.type === 'bind')
      .map(({ source, target, read_only }) => [source, target, read_only]);
    assert.deepEqual(binds, name === 'db' ? [[init, '/docker-entrypoint-initdb.d', true]] : [], name);
    assert.deepEqual(base[name].volumes_from ?? [], [], name);
  }
});

test('database, Cube and Keycloak services publish no external listeners', () => {
  const base = services([]);
  const allowed = {
    db: ['18452:5432/tcp'],
    cube: ['18451:4000/tcp'],
    'cube-refresh': [],
    cubestore: [],
    keycloak: [],
  };
  for (const name of coreServices) {
    const ports = (base[name].ports ?? []).map(port => {
      assert.equal(port.host_ip, '127.0.0.1', name);
      return `${port.published}:${port.target}/${port.protocol ?? 'tcp'}`;
    });
    assert.deepEqual(ports, allowed[name], name);
  }
});

test('optional services keep the same controls and do not weaken the platform', () => {
  const merged = services(['worker', 'renderer', 'ai', 'docs']);
  for (const name of ['platform', 'proxy', 'worker', 'renderer', 'agent', 'egress', 'docs']) check(merged[name], name);
  // Each side owns just its socket directory even though both root filesystems are read-only.
  for (const [name, own, peer] of [['platform', 'tickets', 'renderer'], ['renderer', 'renderer', 'tickets']]) {
    const mount = target => merged[name].volumes.find(v => v.target === '/run/cubebi-' + target);
    assert.ok(mount(own), name);
    assert.notEqual(mount(own).read_only, true, name);
    assert.equal(mount(peer)?.read_only, true, name);
  }
});

test('standalone delivery channels are opt-in and keep SMTP and model credentials separate', () => {
  const worker = services(['worker']).worker;
  assert.deepEqual(Object.keys(worker.environment).sort(), ['APP_DB_URL','CUBEBI_OBSERVABILITY']);
  assert.equal(worker.environment.CUBEBI_OBSERVABILITY, 'false');
  const mail = services(['worker', 'deliveries', 'mailpit']);
  check(mail.mailpit, 'mailpit');
  check(mail.worker, 'worker');
  assert.deepEqual(mail.mailpit.ports.map(p => [p.host_ip,p.published,p.target]), [['127.0.0.1','18570',8025]]);
  assert.equal(mail.worker.environment.CUBEBI_SMTP_HOST,'mailpit');
  assert.equal(mail.worker.environment.CUBEBI_SMTP_PASSWORD,'');
  assert.ok(!('CUBEBI_SMTP_PASSWORD' in mail.platform.environment));
  assert.ok(!('CUBEJS_API_SECRET' in mail.worker.environment));
  assert.ok(!('CUBEBI_DAILY_ALERTS' in mail.platform.environment));
  const daily = services(['worker','deliveries','alerts']);
  check(daily.worker,'worker');
  assert.equal(daily.worker.environment.CUBEJS_API_SECRET,'synthetic');
  for (const service of [daily.platform,daily.worker]) {
    assert.equal(service.environment.CUBEBI_DAILY_ALERTS, 'true');
    assert.equal(service.environment.CUBEBI_DELIVERIES, 'true');
  }
  assert.deepEqual(Object.keys(daily.worker.networks),['cubebi-net']);
  for (const key of ['AI_AGENT_SECRET','ANTHROPIC_API_KEY','DEEPSEEK_API_KEY','OPENAI_API_KEY','CUBEBI_SESSION_KEY','KEYCLOAK_PLATFORM_CLIENT_SECRET'])
    assert.ok(!(key in daily.worker.environment));
  const ai = services(['worker','deliveries','ai','delivery-ai']);
  check(ai.worker,'worker');
  assert.equal(ai.worker.environment.CUBEBI_SCHEDULED_AI,'true');
  assert.equal(ai.platform.environment.CUBEBI_SCHEDULED_AI,'true');
  assert.deepEqual(Object.keys(ai.worker.networks).sort(),['agent-local','cubebi-net']);
  for (const key of ['ANTHROPIC_API_KEY','DEEPSEEK_API_KEY','OPENAI_API_KEY','CUBEBI_SESSION_KEY','KEYCLOAK_PLATFORM_CLIENT_SECRET'])
    assert.ok(!(key in ai.worker.environment));
});

test('only the agent receives the OpenAI key and the key alone does not select OpenAI', () => {
  for (const provider of [undefined, 'openai']) {
    const settings = { OPENAI_API_KEY: 'synthetic-openai' };
    if (provider) settings.CUBEBI_AI_PROVIDER = provider;
    const { services: stack } = configuration(['worker', 'deliveries', 'ai', 'delivery-ai'], settings);
    for (const name of ['agent', 'egress', 'platform', 'worker']) {
      assert.equal(stack[name].environment.CUBEBI_AI_PROVIDER, provider ?? 'anthropic', name);
    }
    assert.equal(stack.agent.environment.OPENAI_API_KEY, settings.OPENAI_API_KEY);
    for (const [name, service] of Object.entries(stack)) {
      if (name !== 'agent') assert.ok(!('OPENAI_API_KEY' in (service.environment ?? {})), name);
    }
  }
});

test('observability stays internal, with bounded container logs and an optional small pilot profile',()=>{
  const config=services(['worker','ai','pilot']);
  for(const name of ['agent','worker','platform','cube','cube-refresh']){
    assert.equal(config[name].environment.CUBEBI_OBSERVABILITY,'false');
    assert.equal(config[name].logging.driver,'json-file');
    assert.equal(config[name].logging.options['max-file'],'3');
    assert.equal(config[name].logging.options['max-size'],'10m');
    assert.ok(!config[name].ports?.some(p=>p.target===9090));
  }
  assert.equal(config.cube.environment.CUBEJS_CONCURRENCY,'4');
  assert.equal(config.cube.environment.CUBEJS_DB_MAX_POOL,'12');
  assert.equal(config['cube-refresh'].environment.CUBEJS_REFRESH_WORKER_CONCURRENCY,'1');
  assert.equal(config['cube-refresh'].environment.CUBEJS_DB_MAX_POOL,'8');
  assert.equal(config.cubestore.environment.CUBESTORE_EVENT_LOOP_WORKER_THREADS,'2');
  assert.equal(Number(config.cubestore.cpus),2);
});

// docs/runbooks/version-upgrade.md, "Stage the isolated restart". Compose also
// starts transitive dependencies of the named services. After a restore the
// worker can resend accepted mail as soon as it runs, before the entry opens.
function checkStagedRestart(stack) {
  const started = new Set();
  function start(name) {
    if (started.has(name)) return;
    started.add(name);
    for (const dependency of Object.keys(stack[name].depends_on ?? {})) start(dependency);
  }

  for (const name of ['platform', 'cube-refresh', 'realm', 'proxy']) start(name);
  const expected = new Set([...coreServices, 'db-setup', 'migrate', 'realm', 'platform', 'proxy']);
  if (stack['directory-egress']) expected.add('directory-egress');
  assert.deepEqual(started, expected, 'reconcile with dispatch and HTTPS entry stopped');

  start('worker');
  expected.add('worker');
  if (stack['smtp-egress']) expected.add('smtp-egress');
  assert.deepEqual(started, expected, 'verify dispatch before opening the HTTPS entry');

  start('https-entry');
  assert.deepEqual(started, new Set(Object.keys(stack)), 'final start covers the isolated profile');
}

for (const directory of [false, true]) for (const smtp of [false, true]) for (const ai of [false, true]) {
  test(`standalone isolation with directory mail=${directory}, report SMTP=${smtp} and scheduled AI=${ai}`, () => {
    const overlays = ['worker', 'deliveries'];
    if (ai) overlays.push('ai', 'delivery-ai');
    overlays.push('standalone-https', 'isolated');
    if (smtp) overlays.push('isolated-smtp');
    if (directory) overlays.push('isolated-keycloak-smtp');
    const { services: stack, networks } = configuration(overlays, {
      CUBEBI_TLS_DIR: '/synthetic',
      CUBEBI_PUBLIC_URL: 'https://reports.example.test:18450',
      CUBEBI_MAIL_ENABLED: 'true',
      CUBEBI_SMTP_HOST: 'smtp.example.test',
      CUBEBI_SMTP_PASSWORD: 'synthetic',
    });
    if (!ai) checkStagedRestart(stack);
    const outside = { 'https-entry': 'front-port' };
    if (smtp) outside['smtp-egress'] = 'smtp-uplink';
    if (directory) outside['directory-egress'] = 'directory-uplink';
    if (ai) outside.egress = 'uplink';
    for (const [name, service] of Object.entries(stack)) {
      const links = Object.keys(service.networks);
      assert.deepEqual(links.filter(n => !networks[n].internal), outside[name] ? [outside[name]] : [], name);
      const ports = (service.ports ?? []).map(p => [p.host_ip, p.published, p.target]);
      assert.deepEqual(ports, name === 'https-entry' ? [['127.0.0.1', '18450', 8443]] : [], name);
      if (name !== 'worker') assert.ok(!('CUBEBI_SMTP_PASSWORD' in (service.environment ?? {})), name);
      if (name in outside) {
        check(service, name);
        assert.deepEqual(service.volumes ?? [], []);
      }
    }
    function members(network) {
      return Object.keys(stack).filter(name => network in stack[name].networks).sort();
    }
    assert.deepEqual(members('front-link'), ['https-entry', 'proxy']);
    // An early dynamic allocation can steal the other service's fixed IP.
    const links = ['front-link'];
    if (smtp) links.push('smtp-link');
    if (directory) links.push('directory-mail');
    for (const link of links) {
      const addresses = members(link).map(name => stack[name].networks[link].ipv4_address);
      assert.ok(addresses.every(Boolean) && new Set(addresses).size === 2);
    }
    assert.deepEqual(stack['https-entry'].environment ?? {}, {});
    assert.equal(stack.proxy.networks['cubebi-net'].ipv4_address, '10.246.10.250');
    assert.equal(stack['https-entry'].extra_hosts[0], 'proxy=' + stack.proxy.networks['front-link'].ipv4_address);
    assert.deepEqual(members('smtp-link'), smtp ? ['smtp-egress', 'worker'] : []);
    for (const name of ['worker', 'platform']) assert.equal(stack[name].environment.CUBEBI_MAIL_ENABLED, String(smtp));
    assert.equal(stack.worker.environment.CUBEBI_SMTP_PASSTHROUGH, smtp ? 'true' : undefined);
    assert.deepEqual(Object.keys(stack.worker.networks).sort(), [
      ...(ai ? ['agent-local'] : []), 'cubebi-net', ...(smtp ? ['smtp-link'] : []),
    ]);
    for (const [client, service, port] of [
      ['worker', 'smtp-egress', '2525'], ['keycloak', 'directory-egress', 'Number(process.env.CUBEBI_SMTP_PORT)'],
    ]) {
      if (!stack[service]) continue;
      assert.equal(stack[client].depends_on[service].condition, 'service_healthy');
      const probe = stack[service].healthcheck.test;
      assert.deepEqual(probe.slice(0, 3), ['CMD', 'node', '-e']);
      assert.ok(probe[3].includes(`connect(${port},'127.0.0.1')`));
      assert.notEqual(stack[service].environment.CUBEBI_SMTP_PEER, '127.0.0.1');
    }
    assert.deepEqual(members('directory-mail'), directory ? ['directory-egress', 'keycloak'] : []);
    assert.deepEqual(members('directory-uplink'), directory ? ['directory-egress'] : []);
    if (directory) {
      const relay = stack['directory-egress'];
      assert.deepEqual(relay.command, ['node', 'dist/passthrough-main.js', 'directory-smtp']);
      assert.deepEqual(relay.environment, {
        CUBEBI_SMTP_HOST: 'smtp.example.test',
        CUBEBI_SMTP_PORT: '587',
        CUBEBI_SMTP_PEER: stack.keycloak.networks['directory-mail'].ipv4_address,
      });
      assert.deepEqual(stack.keycloak.extra_hosts, ['smtp.example.test=' + relay.networks['directory-mail'].ipv4_address]);
      assert.deepEqual(relay.extra_hosts ?? [], []);
    } else {
      assert.deepEqual(stack.keycloak.extra_hosts ?? [], []);
    }
    if (smtp) assert.deepEqual(stack['smtp-egress'].environment, {
      CUBEBI_SMTP_HOST: 'smtp.example.test',
      CUBEBI_SMTP_PORT: '587',
      CUBEBI_SMTP_PEER: stack.worker.networks['smtp-link'].ipv4_address,
    });
  });
}
