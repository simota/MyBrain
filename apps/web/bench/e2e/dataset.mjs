// Deterministic maps for the end-to-end benchmark. Sizes bracket what the product allows: a map holds
// at most 200 nodes and 20,000 UTF-8 bytes of Markdown per node (src/domain/draftValidation.ts).

function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const WORDS = ['顧客', '課題', '仮説', '検証', '価値', '収益', '競合', '導入', '運用', '費用', '継続', '学習', '提案', '現場', '判断', '指標', '習慣', '負担', '信頼', '時間'];
const TYPES = ['idea', 'customer', 'problem', 'solution', 'revenue', 'competitor', 'risk', 'mvp', 'learning'];

export const PROFILES = {
  // An everyday map, short notes.
  medium: { nodes: 50, withBody: 0.4, bodyBytes: [200, 1500], comments: 10, connections: 5 },
  // A long-lived map close to the node limit; room is left for the benchmark to add cards.
  large: { nodes: 180, withBody: 0.5, bodyBytes: [300, 4000], comments: 60, connections: 30 },
  // Every note at the limit the product accepts.
  limit: { nodes: 180, withBody: 1, bodyBytes: [19000, 19900], comments: 200, connections: 100 },
};

export function makeDraft(profileName, title, seed = 1) {
  const profile = PROFILES[profileName];
  const next = random(seed);
  const pick = (items) => items[Math.floor(next() * items.length)];
  const phrase = (count) => Array.from({ length: count }, () => pick(WORDS)).join('');
  const body = (bytes) => {
    let text = `## ${phrase(3)}\n\n`;
    let size = Buffer.byteLength(text);
    for (let line = 0; ; line += 1) {
      const block = line % 4 === 0
        ? `${phrase(12)}、**${phrase(2)}**と${phrase(8)}。\n\n`
        : line % 4 === 3 ? `- [ ] ${phrase(6)}\n\n` : `- ${phrase(5)}は${phrase(4)}\n`;
      const length = Buffer.byteLength(block);
      if (size + length > bytes) return text;
      text += block;
      size += length;
    }
  };

  const nodes = [{
    id: 'root', label: title, type: 'root', description: phrase(10),
    position: { left: '50%', top: '50%' }, createdBy: 'user',
  }];
  for (let index = 1; index < profile.nodes; index += 1) {
    // Seven main branches, then roughly three children a card: about five levels at 180 nodes.
    const parent = index <= 7 ? nodes[0] : nodes[1 + Math.floor((index - 8) / 3)];
    const [low, high] = profile.bodyBytes;
    nodes.push({
      id: `n-${index}`,
      label: phrase(2 + Math.floor(next() * 4)),
      type: pick(TYPES),
      description: phrase(5 + Math.floor(next() * 15)),
      position: { left: `${(index % 14) * 22 - 100}%`, top: `${Math.floor(index / 14) * 40 - 200}%` },
      parentId: parent.id,
      createdBy: next() < 0.3 ? 'ai' : 'user',
      ...(next() < 0.2 ? { subitems: [`甲${phrase(3)}`, `乙${phrase(3)}`] } : {}),
      ...(next() < profile.withBody
        ? { markdownContent: { body: body(Math.floor(low + next() * (high - low))), updatedAt: '2026-01-01T00:00:00.000Z' } }
        : {}),
    });
  }
  const connections = Array.from({ length: profile.connections }, (_, index) => ({
    id: `c-${index}`, sourceNodeId: `n-${1 + index % (profile.nodes - 30)}`, targetNodeId: `n-${29 + index % (profile.nodes - 30)}`, kind: 'custom',
  }));
  const nodeComments = Array.from({ length: profile.comments }, (_, index) => ({
    id: `local-comment-${index + 1}`, nodeId: nodes[index % nodes.length].id, body: phrase(20),
    commenterLabel: '自分', createdAtLabel: '1/1 09:00', createdAt: '2026-01-01T00:00:00.000Z', scope: 'local_note',
  }));
  return {
    version: 1, hasStarted: true, theme: title, nodes, connections, nodeComments,
    selectedNodeId: 'root', selectedPromptActionId: 'customer_profile',
  };
}
