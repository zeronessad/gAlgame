// Only AI connection fields are protected. Model IDs, URLs and local edits stay readable.
// Prefixes are versioned per host so a copied ciphertext cannot be mistaken for an API key.
export function credentialStore(host, transform) {
  const prefix = 'galgame-protected:v1:' + host + ':';
  let cache = new Map();
  async function process(config, writing) {
    const result = structuredClone(config);
    const next = new Map();
    // Nodes often share a provider. Open the same record once per read,
    // without reusing cleartext when the next configuration is loaded.
    const opened = new Map();
    let migrate = false;
    const stack = [result];
    while (stack.length) {
      const object = stack.pop();
      if (!object || typeof object !== 'object') continue;
      for (const [name, value] of Object.entries(object)) {
        if (value && typeof value === 'object') stack.push(value);
        if (name !== 'apiKey' || typeof value !== 'string' || !value) continue;
        if (writing) {
          let sealed = next.get(value) || cache.get(value);
          if (!sealed) {
            const raw = await transform('seal', value);
            if (!raw || typeof raw !== 'string') throw Error('设备无法保护密钥，已取消写入。');
            sealed = prefix + raw;
          }
          next.set(value, sealed);
          object[name] = sealed;
        } else if (value.startsWith('galgame-protected:')) {
          if (!value.startsWith(prefix)) throw Error('密钥属于其他平台或配置版本。');
          const clear = opened.get(value) ?? await transform('open', value.slice(prefix.length));
          if (!clear || typeof clear !== 'string') throw Error('当前设备或账户无法读取密钥。');
          opened.set(value, clear);
          object[name] = clear;
          next.set(clear, value);
        } else migrate = true;
      }
    }
    // Drop removed keys, including after the final connection is cleared.
    cache = next;
    return { config: result, migrate };
  }
  return {
    decode: config => process(config, false),
    encode: async config => (await process(config, true)).config
  };
}

export function protectedConfig(request, vault) {
  if (!vault) return request;
  return async payload => {
    if (payload.action === 'save') return request({ ...payload, config: await vault.encode(payload.config) });
    const snapshot = await request(payload);
    return { ...snapshot, ...await vault.decode(snapshot.config) };
  };
}
