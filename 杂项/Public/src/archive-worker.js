import { createZip, readZip } from './zip.js';

self.onmessage = async ({ data: { operation, input, options } }) => {
  try {
    if (operation === 'read') {
      // Hand over only verified ranges. The receiver can slice them while we
      // checksum the next group, and publishes the map only at successful EOF.
      let entries = [];
      const onEntry = (name, entry) => entries.push([name, entry]);
      const progress = percent => {
        self.postMessage({ progress: percent, entries });
        entries = [];
      };
      await readZip(input, { ...options, progress, onEntry, storedRanges: true });
    } else {
      self.postMessage({ result: await createZip(input, options) });
    }
  } catch (error) {
    self.postMessage({ error: error.message || 'ZIP 处理失败' });
  }
};
