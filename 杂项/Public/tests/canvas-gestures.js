// Runs inside a disposable host, against actual, mounted application canvases.
function checkCanvasEndpoints(shell, name) {
  const handles = kind => Array.from(shell.querySelectorAll('.rf-handle-' + kind), item => {
    const rect = item.getBoundingClientRect();
    return [rect.x + rect.width/2, rect.y + rect.height/2];
  });
  const sockets = [handles('source'), handles('target')];
  const paths = shell.querySelectorAll('.rf-edge-path, .story-rf-edge');
  if (!paths.length) throw Error(name + ': no visible paths');
  for (const path of paths) {
    for (const end of [0, 1]) {
      const p = path.getPointAtLength(end * path.getTotalLength()).matrixTransform(path.getScreenCTM());
      const distance = Math.min(...sockets[end].map(([x,y]) => Math.hypot(x-p.x,y-p.y)));
      if (!(distance <= 2)) throw Error(name + ': detached ' + end + ' by ' + distance + 'px');
    }
  }
}
async function exerciseCanvas(container, name, resize) {
  const shell = container.querySelector('.rf-canvas-shell');
  const node = shell?.querySelector('.rf-node');
  const edge = () => shell?.querySelector('.rf-edge-hit');
  const layer = shell?.querySelector('.rf-viewport');
  const check = (ok, why) => { if (!ok) throw Error(name + ': ' + why); };
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  check(node && edge() && layer && shell.clientWidth > 0, 'empty canvas');
  shell.scrollIntoView({behavior:'instant',block:'center'});
  await delay(60);
  checkCanvasEndpoints(shell, name + ' start');
  const rect = shell.getBoundingClientRect();
  const send = (target, action, x, y, pointerId = 1) => {
    target.dispatchEvent(new PointerEvent('pointer' + action, {
      pointerType: 'touch', pointerId, isPrimary: pointerId === 1, bubbles: true,
      cancelable: true, clientX: x, clientY: y, button: 0, buttons: action === 'up' ? 0 : 1
    }));
  };
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  const view = () => new DOMMatrix(getComputedStyle(layer).transform);
  const zoom = () => view().a;
  const translated = (start, dx, dy, message) => {
    const end = view();
    check(Math.abs(start.e + dx - end.e) <= 1 && Math.abs(start.f + dy - end.f) <= 1 &&
      Math.abs(start.a - end.a) < .001, message);
  };
  const initial = view();
  send(shell, 'down', x, y);
  send(shell, 'move', x+10.5, y-8);
  translated(initial, 10.5, -8, 'pan lagged the first pointermove');
  send(shell, 'up', x+28, y-22);
  translated(initial, 28, -22, 'pan lost final sample');
  send(shell, 'down', x+28, y-22);
  send(shell, 'up', x, y);
  translated(initial, 0, 0, 'quick pan without move event');
  const before = zoom();
  send(shell, 'down', x - 55, y);
  send(shell, 'down', x + 55, y, 2);
  send(shell, 'move', x + 88, y, 2);
  send(shell, 'up', x + 88, y, 2);
  const afterPinch = view();
  send(shell, 'move', x - 36, y + 8);
  translated(afterPinch, 19, 8, 'remaining finger frozen after pinch');
  send(shell, 'up', x - 55, y);
  translated(afterPinch, 0, 0, 'remaining finger lost release');
  await delay(70);
  check(zoom() > before, 'pinch ignored');
  checkCanvasEndpoints(shell, name + ' pinch');
  // A renderer can coalesce the entire move before the first finger lifts.
  // A second contact over a tool must still belong to the same gesture.
  const enlarged = zoom();
  const overlay = shell.querySelector('.rf-floating-palette') || shell;
  send(shell, 'down', x-48, y);
  send(overlay, 'down', x+48, y, 2);
  send(overlay, 'up', x+24, y, 2);
  send(shell, 'up', x-48, y);
  await delay(80);
  check(zoom() < enlarged, 'lost last pinch sample over toolbar');
  checkCanvasEndpoints(shell, name + ' release');
  const old = node.style.transform, path = edge().getAttribute('d');
  const n = node.getBoundingClientRect();
  send(node, 'down', n.x + n.width / 2, n.y + n.height / 2);
  send(shell, 'up', n.x + n.width / 2 + 20, n.y + n.height / 2 + 9);
  const quick = node.getBoundingClientRect();
  check(Math.abs(quick.x - n.x - 20) <= 1 && Math.abs(quick.y - n.y - 9) <= 1,
    'short node drag was treated as a tap');
  checkCanvasEndpoints(shell, name + ' quick drag');
  send(node, 'down', n.x + n.width / 2, n.y + n.height / 2);
  for (let i = 1; i <= 12; i++) send(shell, 'move', n.x + n.width / 2 + i, n.y + n.height / 2 + i * 2);
  send(shell, 'up', n.x + n.width / 2 + 12, n.y + n.height / 2 + 24);
  await delay(80);
  check(node.style.transform !== old && edge().getAttribute('d') !== path, 'drag lost or detached edge');
  checkCanvasEndpoints(shell, name + ' drag');
  if (resize) {
    // Rotate during a single-finger drag. The observer fires while the
    // gesture owns the transform and must fit the new box after release.
    const oldWidth = shell.clientWidth;
    send(shell, 'down', x, y);
    await resize(390, 844);
    send(shell, 'cancel', x, y);
    await delay(120);
    check(shell.clientWidth < oldWidth, 'canvas does not follow portrait');
    checkCanvasEndpoints(shell, name + ' rotate');
    const b = shell.getBoundingClientRect();
    const count = [...shell.querySelectorAll('.rf-node')].filter(item => {
      const n = item.getBoundingClientRect(), cx = n.x+n.width/2, cy = n.y+n.height/2;
      return cx >= b.left && cx < b.right && cy >= b.top && cy < b.bottom;
    }).length;
    check(count >= 2, 'rotation stranded nodes: ' + count);
    await resize(844,390);
    checkCanvasEndpoints(shell, name + ' landscape');
    await resize(800,1140);
    shell.scrollIntoView({behavior:'instant',block:'center'});
    await delay(100);
  }
  let hit;
  for (const e of shell.querySelectorAll('.rf-edge-hit')) {
    for (const fraction of [.5,.33,.67,.25,.75]) {
      const p = e.getPointAtLength(e.getTotalLength()*fraction).matrixTransform(e.getScreenCTM());
      const target = document.elementFromPoint(p.x,p.y);
      if (target?.closest('.rf-edge-group') === e.parentNode) {
        hit = {target,x:p.x,y:p.y};
        break;
      }
    }
    if (hit) break;
  }
  check(hit, 'no tappable edge at the rendered coordinates');
  const startEdge = view();
  send(hit.target, 'down', hit.x, hit.y);
  send(hit.target, 'move', hit.x + 24, hit.y + 13);
  translated(startEdge, 24, 13, 'connector swallowed pan');
  send(hit.target, 'up', hit.x + 24, hit.y + 13);
  send(hit.target, 'down', hit.x + 24, hit.y + 13);
  send(hit.target, 'up', hit.x, hit.y);
  translated(startEdge, 0, 0, 'connector roundtrip drift');
  check(!shell.querySelector('.rf-edge-group.is-selected'), 'swipe activated edge');
  checkCanvasEndpoints(shell, name + ' edge pan');
  send(hit.target, 'down', hit.x, hit.y);
  send(hit.target, 'up', hit.x, hit.y);
  await delay(100);
  check(shell.querySelector('.rf-edge-group.is-selected'), 'edge not selected');
}
