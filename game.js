(() => {
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const rollBtn = document.getElementById('rollBtn');
  const resetBtn = document.getElementById('resetBtn');
  const diceEl = document.getElementById('dice');
  const turnEl = document.getElementById('turn');
  const hintEl = document.getElementById('hint');
  const taskModeSel = document.getElementById('taskMode');
  const taskCountInput = document.getElementById('taskCount');
  const taskSpacingInput = document.getElementById('taskSpacing');
  const taskOverlay = document.getElementById('taskOverlay');
  const taskTextEl = document.getElementById('taskText');
  const taskDoneBtn = document.getElementById('taskDone');
  const taskFailBtn = document.getElementById('taskFail');
  const victoryOverlay = document.getElementById('victoryOverlay');
  const victoryListEl = document.getElementById('victoryList');
  const victoryOption1 = document.getElementById('victoryOption1');
  const victoryOption2 = document.getElementById('victoryOption2');
  const victoryOption3 = document.getElementById('victoryOption3');
  const gridSizeInput = document.getElementById('gridSize');

  // Retina scale
  function fitCanvas() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 720;
    const cssH = canvas.clientHeight || 720;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  fitCanvas();
  window.addEventListener('resize', () => { fitCanvas(); initBoard(); draw(); });

  // Game constants
  let GRID = 11; // grid cells per axis (configurable)
  let N = 0; // spiral path length
  const TASK_COUNT = 12; // number of task tiles per game

  const COLORS = {
    pink: '#ff6fa8',
    blue: '#58b0ff',
    text: getCSS('--text') || '#e9eef3',
    muted: getCSS('--muted') || '#9aa6b2',
    panel: getCSS('--panel') || '#181c20',
  };

  function getCSS(varName){
    return getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  }

  // Geometry helpers
  function polar(xc, yc, r, ang){
    return { x: xc + r * Math.cos(ang), y: yc + r * Math.sin(ang) };
  }

  function lerp(a,b,t){ return a + (b-a)*t; }
  function lerpPt(p,q,t){ return { x: lerp(p.x,q.x,t), y: lerp(p.y,q.y,t) }; }

  // Board model
  const board = {
    cx: 360,
    cy: 360,
    ring: [], // [{x,y}] spiral path
    ringGrid: [], // [{gx,gy}]
    taskSet: new Set(), // indices with tasks
    base: [[], []], // per player positions (1 piece now)
    finishPx: { x: 0, y: 0 },
    grid: {
      left: 0, top: 0, cell: 0,
    }
  };

  function initBoard(){
    GRID = getGridSize();
    const w = canvas.width / (window.devicePixelRatio || 1);
    const h = canvas.height / (window.devicePixelRatio || 1);
    const size = Math.min(w, h) - 80;
    const cell = size / (GRID - 1);
    const left = (w - size) / 2;
    const top = (h - size) / 2;
    board.grid = { left, top, cell };
    board.cx = w/2; board.cy = h/2;

    // Build spiral path (回字型) within bounds (1..GRID-2)
    let leftG = 1, rightG = GRID-2, topG = 1, bottomG = GRID-2;
    const ringGrid = [];
    while (leftG <= rightG && topG <= bottomG){
      for (let gx=leftG; gx<=rightG; gx++) ringGrid.push({gx, gy: topG});
      for (let gy=topG+1; gy<=bottomG; gy++) ringGrid.push({gx: rightG, gy});
      if (bottomG>topG) for (let gx=rightG-1; gx>=leftG; gx--) ringGrid.push({gx, gy: bottomG});
      if (rightG>leftG) for (let gy=bottomG-1; gy>=topG+1; gy--) ringGrid.push({gx: leftG, gy});
      leftG++; rightG--; topG++; bottomG--;
    }
    board.ringGrid = ringGrid;
    board.ring = ringGrid.map(g => gridToPx(g.gx, g.gy));
    N = board.ring.length;
    
    // Start: both players share same start (index 0)
    players[0].startIndex = 0;
    players[1].startIndex = 0;

    // Finish at the last spiral cell (center)
    board.finishPx = board.ring[N-1];

    // Bases: one per side near corners
    board.base = [[],[]];
    board.base[0] = [gridToPx(2,2)]; // pink near top-left
    board.base[1] = [gridToPx(GRID-3,GRID-3)]; // blue near bottom-right
  }

  // Players and pieces
  const players = [
    { id: 0, name: '粉方', color: COLORS.pink, startIndex: 0 },
    { id: 1, name: '蓝方', color: COLORS.blue, startIndex: 0 },
  ];

  function makePiece(ownerId){
    return {
      ownerId,
      state: 'base', // 'base' | 'ring' | 'finished'
      trackIndex: null, // when on ring
      stepsFromStart: 0,
    };
  }

  const state = {
    pieces: [],
    turn: 0, // player id
    dice: null,
    awaitingMove: false,
    streakSix: 0, // consecutive sixes
    bonusTurns: [0,0],
    skipTurns: [0,0],
    blockingTask: false,
    taskCallbacks: null,
    gameOver: false,
    anim: {
      active: false,
      pieceIndex: -1,
      queue: [], // list of ring indices to step to (final tile sequence)
      fromPos: null, // {x,y}
      toPos: null,   // {x,y}
      t: 0,
      dur: 220, // ms per step
      last: 0,
      launching: false,
      overridePos: null,
    },
    bonusGrantedThisRoll: false,
    autoRollNext: false,
  };

  function initGame(){
    state.pieces = [];
    for (let pid=0; pid<2; pid++){
      const pc = makePiece(pid);
      // 默认起始位置：都在起点格
      pc.state = 'ring';
      pc.trackIndex = players[pid].startIndex || 0;
      pc.stepsFromStart = pc.trackIndex; // 起点为 0
      state.pieces.push(pc);
    }
    state.turn = 0;
    state.dice = null;
    state.awaitingMove = false;
    state.streakSix = 0;
    state.bonusTurns = [0,0];
    state.skipTurns = [0,0];
    state.blockingTask = false;
    state.gameOver = false;
    state.anim = { active:false, pieceIndex:-1, queue:[], fromPos:null, toPos:null, t:0, dur:220, last:0, launching:false, overridePos:null };
    state.autoRollNext = false;
    state.lastMoveStart = 0;
    assignRandomTasks();
    updateHUD();
    draw();
  }

  // Rendering
  function drawHeart(g, x, y, size, fill, stroke = '#fff', strokeW = 1.2){
    const s = size;
    g.save();
    g.translate(x, y);
    g.beginPath();
    g.moveTo(0, -s*0.25);
    g.bezierCurveTo(s*0.5, -s*0.9, s*1.1, -s*0.05, 0, s*0.9);
    g.bezierCurveTo(-s*1.1, -s*0.05, -s*0.5, -s*0.9, 0, -s*0.25);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = strokeW;
    g.strokeStyle = stroke;
    g.stroke();
    g.restore();
  }

  function drawStar(g, x, y, radius, fill, stroke = '#fff', strokeW = 1){
    const spikes = 5;
    const outer = radius;
    const inner = radius * 0.5;
    let rot = -Math.PI / 2; // start at top
    const step = Math.PI / spikes;
    g.save();
    g.beginPath();
    g.moveTo(x + Math.cos(rot) * outer, y + Math.sin(rot) * outer);
    for (let i=0; i<spikes; i++){
      rot += step;
      g.lineTo(x + Math.cos(rot) * inner, y + Math.sin(rot) * inner);
      rot += step;
      g.lineTo(x + Math.cos(rot) * outer, y + Math.sin(rot) * outer);
    }
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = strokeW;
    g.strokeStyle = stroke;
    g.stroke();
    g.restore();
  }

  function draw(){
    const w = canvas.width / (window.devicePixelRatio || 1);
    const h = canvas.height / (window.devicePixelRatio || 1);
    ctx.clearRect(0,0,w,h);

    // Board background with grid
    const { left, top, cell } = board.grid;
    ctx.save();
    ctx.translate(0.5,0.5);
    ctx.fillStyle = '#0b0f14';
    ctx.fillRect(left-20, top-20, cell*(GRID-1)+40, cell*(GRID-1)+40);
    ctx.strokeStyle = '#2a3640';
    ctx.lineWidth = 1;
    for (let i=0;i<GRID;i++){
      // vertical lines
      const x = left + i*cell;
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + cell*(GRID-1)); ctx.stroke();
      // horizontal
      const y = top + i*cell;
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + cell*(GRID-1), y); ctx.stroke();
    }

    // Path markers as squares on grid (spiral)
    // Draw path polyline for clarity
    if (N > 1){
      ctx.beginPath();
      ctx.moveTo(board.ring[0].x, board.ring[0].y);
      for (let i=1;i<N;i++) ctx.lineTo(board.ring[i].x, board.ring[i].y);
      ctx.strokeStyle = 'rgba(255,255,255,.25)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    for (let i=0;i<N;i++){
      const p = board.ring[i];
      const isTask = board.taskSet.has(i);
      const size = isTask? cell*0.7 : cell*0.6;
      roundedRect(ctx, p.x - size/2, p.y - size/2, size, size, 4);
      ctx.fillStyle = isTask? 'rgba(255, 143, 179, .5)' : 'rgba(255,255,255,.26)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.10)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (isTask){
        drawStar(ctx, p.x, p.y, Math.max(8, Math.min(12, cell*0.28)), 'rgba(255, 200, 120, .9)', 'rgba(0,0,0,.4)', 1);
      }
    }

    // Start markers and labels
    for (let pid=0; pid<2; pid++){
      const sIdx = players[pid].startIndex;
      const p = board.ring[sIdx];
      drawHeart(ctx, p.x, p.y, 12, pid===0?COLORS.pink:COLORS.blue, 'rgba(255,255,255,.6)', 1.2);
    }
    if (N>0){
      const s = board.ring[0];
      drawGlowCircle(ctx, s.x, s.y, Math.max(16, board.grid.cell*0.45), 'rgba(80, 220, 170, .15)', 'rgba(80, 220, 170, .8)');
      ctx.fillStyle = 'rgba(80, 220, 170, 1)';
      ctx.font = 'bold 14px system-ui, Arial';
      ctx.fillText('S', s.x - 4, s.y - 12);
    }

    // Bases
    for (let pid=0; pid<2; pid++){
      const basePts = board.base[pid];
      for (const pt of basePts){
        drawHeart(ctx, pt.x, pt.y, 14, 'rgba(255,255,255,.06)', 'rgba(255,255,255,.1)', 1);
      }
    }

    // Finish (center) marker
    drawHeart(ctx, board.finishPx.x, board.finishPx.y, 10, 'rgba(255,220,100,.15)', 'rgba(255,220,100,.4)', 1.2);
    drawGlowCircle(ctx, board.finishPx.x, board.finishPx.y, Math.max(16, board.grid.cell*0.45), 'rgba(255, 200, 90, .15)', 'rgba(255, 200, 120, .85)');
    ctx.fillStyle = 'rgba(255, 200, 120, 1)';
    ctx.font = 'bold 14px system-ui, Arial';
    ctx.fillText('F', board.finishPx.x - 4, board.finishPx.y - 12);

    // Pieces
    const pieceSize = 14;
    for (let i=0;i<state.pieces.length;i++){
      const pc = state.pieces[i];
      let pos = piecePosition(pc, i);
      if (state.anim.active && i === state.anim.pieceIndex && state.anim.overridePos){
        pos = state.anim.overridePos;
      }
      if (!pos) continue;
      const color = players[pc.ownerId].color;
      drawHeart(ctx, pos.x, pos.y, pieceSize, color, 'rgba(0,0,0,.6)', 1.4);
      // owner ring for current player
      if (pc.ownerId === state.turn){
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, pieceSize*0.9, 0, Math.PI*2);
        ctx.strokeStyle = 'rgba(255,255,255,.15)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // Auto-move mode: no selection highlights

    ctx.restore();
  }

  function roundedRect(g, x, y, w, h, r){
    if (g.roundRect){ g.beginPath(); g.roundRect(x,y,w,h,r); return; }
    const rr = Math.min(r, w/2, h/2);
    g.beginPath();
    g.moveTo(x+rr, y);
    g.lineTo(x+w-rr, y);
    g.quadraticCurveTo(x+w, y, x+w, y+rr);
    g.lineTo(x+w, y+h-rr);
    g.quadraticCurveTo(x+w, y+h, x+w-rr, y+h);
    g.lineTo(x+rr, y+h);
    g.quadraticCurveTo(x, y+h, x, y+h-rr);
    g.lineTo(x, y+rr);
    g.quadraticCurveTo(x, y, x+rr, y);
    g.closePath();
  }

  function drawGlowCircle(g, x, y, r, fill, stroke){
    g.save();
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI*2);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = stroke;
    g.stroke();
    g.restore();
  }

  function piecePosition(pc, idx){
    if (pc.state === 'base'){
      const baseArr = board.base[pc.ownerId];
      return baseArr[0];
    }
    if (pc.state === 'ring'){
      return board.ring[pc.trackIndex];
    }
    if (pc.state === 'finished'){
      return board.finishPx;
    }
    return null;
  }

  function updateHUD(){
    const p = players[state.turn];
    turnEl.textContent = `当前回合：${p.name}`;
    if (state.gameOver){
      hintEl.textContent = '游戏结束，点击重开开始新局';
    } else if (state.blockingTask){
      hintEl.textContent = '完成或放弃任务以继续回合';
    } else if (state.anim.active){
      hintEl.textContent = '移动中…';
    } else {
      hintEl.textContent = '点击“掷骰子”自动行动';
    }
    diceEl.textContent = state.dice==null ? '—' : String(state.dice);
  }

  // Input
  rollBtn.addEventListener('click', () => {
    if (state.blockingTask || state.anim.active || state.gameOver) return; // wait task or anim or game over
    roll();
  });
  resetBtn.addEventListener('click', () => { initGame(); });

  function roll(){
    const v = 1 + Math.floor(Math.random()*6);
    state.dice = v;
    if (v === 6) state.streakSix++; else state.streakSix = 0;
    state.bonusGrantedThisRoll = false;
    updateHUD();
    autoMoveCurrent();
  }

  function autoMoveCurrent(){
    const pid = state.turn;
    const idx = state.pieces.findIndex(p => p.ownerId === pid);
    if (idx < 0){ endTurn(); return; }
    const pc = state.pieces[idx];
    const d = state.dice;
    if (pc.state === 'base'){
      // 无需 6 点：直接回到起点并按照点数前进
      const start = players[pc.ownerId].startIndex || 0;
      pc.state = 'ring';
      pc.trackIndex = start;
      pc.stepsFromStart = start;
      const path = buildPathWithBounce(pc.stepsFromStart, d);
      if (path.length === 0){ endTurn(); return; }
      // 记录起始位置用于任务检查
      state.lastMoveStart = pc.stepsFromStart;
      startStepAnimation(idx, path, { checkTaskOnFinal: true });
      return;
    }
    if (pc.state === 'ring'){
      // Build step-by-step path with bounce
      const path = buildPathWithBounce(pc.stepsFromStart, d);
      if (path.length === 0){ endTurn(); return; }
      // 记录起始位置用于任务检查
      state.lastMoveStart = pc.stepsFromStart;
      startStepAnimation(idx, path, { checkTaskOnFinal: true });
      return;
    }
    if (pc.state === 'finished'){
      endTurn();
      return;
    }
  }

  function endTurn(){
    // handle extra or bonus
    let stay = false;
    if (state.dice === 6) stay = true;
    else if (state.bonusTurns[state.turn] > 0){
      state.bonusTurns[state.turn]--; stay = true;
    }
    state.dice = null;
    state.awaitingMove = false;
    if (!stay){
      let next = (state.turn + 1) % players.length;
      // apply skips (at most 2 checks to avoid loops in 2-player game)
      for (let tries=0; tries<2; tries++){
        if (state.skipTurns[next] > 0){ state.skipTurns[next]--; next = (next + 1) % players.length; }
      }
      state.turn = next;
      updateHUD();
      draw();
    } else {
      // Stay on same player; optionally auto-roll if this stay is due to task reward
      const shouldAuto = !!state.autoRollNext;
      if (state.bonusTurns[state.turn] === 0) {
        // consumed the single bonus from task
        // leave autoRollNext flag to control auto roll
      }
      updateHUD();
      draw();
      if (shouldAuto){
        state.autoRollNext = false;
        // slight delay to let players see state
        setTimeout(() => { if (!state.blockingTask && !state.anim.active && !state.gameOver) roll(); }, 350);
      }
    }
  }

  function captureAt(trackIndex, ownerId){
    for (const other of state.pieces){
      if (other.state==='ring' && other.trackIndex===trackIndex && other.ownerId!==ownerId){
        // send to start position (beginning of track)
        const startPosition = players[other.ownerId].startIndex || 0;
        other.state = 'ring';
        other.trackIndex = startPosition;
        other.stepsFromStart = startPosition;
      }
    }
  }

  function afterMove(pc, idx, maybeTask){
    // Check win
    if (checkWin(state.turn)){
      hintEl.textContent = `${players[state.turn].name} 获胜！`;
      state.awaitingMove = false;
      state.gameOver = true;
      draw();
      openVictoryFor(state.turn);
      return;
    }
    draw();
    // End or keep turn based on dice/bonus
    endTurn();
  }

  function checkWin(pid){
    for (const pc of state.pieces){
      if (pc.ownerId===pid && pc.state==='finished') return true;
    }
    return false;
  }

  function getCanvasPoint(ev){
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const x = (ev.clientX - rect.left);
    const y = (ev.clientY - rect.top);
    return { x, y };
  }

  // Boot
  initBoard();
  initGame();
  draw();

  // --- Tasks system ---
  const TASKS_MILD = [
    '亲亲额头或脸颊各一次（各 1 秒）',
    '抱抱 10 秒，并说一句最想听的话',
    '夸对方 3 句，不能重复词',
    '和对方对视 15 秒，不能笑',
    '给对方做 30 秒肩颈放松',
    '分享一个只告诉 TA 的小秘密',
    '土味情话时间：来一段原创告白',
    '选一首歌，贴贴轻摇 20 秒',
    '在对方手背画个小爱心并吹一吹',
    '说出此刻最让你心动的 3 件小事',
  ];
  const TASKS_SPICY = [
    '用暧昧的语气夸对方 3 句（不许害羞）',
    '亲吻对方的手背 3 秒并轻声夸赞',
    '贴耳轻语一个“只对你说的小坏话”',
    '拥抱时慢慢贴近，对方耳边说出心跳数',
    '蒙眼 20 秒，由对方温柔引导一个小动作',
    '用嘴比个小爱心，靠近对方脸颊 5 厘米',
    '择一处（安全且礼貌）轻触 3 秒表达心动',
    '说一段略带暧昧的土味情话，但要甜',
    '互相靠肩坐 30 秒，分享一个小幻想',
    '互捏对方脸颊各 3 秒并微笑对视',
  ];

  const REWARDS_MILD = [
    '胜者指定一首歌，贴贴摇 30 秒',
    '胜者收获对方 30 秒肩颈放松',
    '胜者让对方说 3 句真心夸赞',
    '胜者与对方相拥 20 秒并闭眼感受',
  ];
  const REWARDS_SPICY = [
    '胜者收获对方耳畔密语一句（暧昧但礼貌）',
    '胜者选择一个部位（安全范围）被轻触 3 秒',
    '胜者享受 5 秒贴脸对视和轻声告白',
    '胜者让对方亲吻手背或脸颊 3 秒',
  ];

  function pickTask(){
    const mode = taskModeSel.value;
    const pool = mode==='spicy' ? TASKS_SPICY : TASKS_MILD;
    if (!pool.length) return null;
    const i = Math.floor(Math.random()*pool.length);
    return pool[i];
  }

  function pickVictoryRewards(){
    const mode = taskModeSel.value;
    const pool = mode==='spicy' ? REWARDS_SPICY : REWARDS_MILD;
    const res = [];
    const used = new Set();
    const count = Math.min(3, pool.length);
    while (res.length < count){
      const i = Math.floor(Math.random()*pool.length);
      if (used.has(i)) continue;
      used.add(i); res.push(pool[i]);
    }
    return res;
  }

  function openVictoryFor(pid){
    const rewards = pickVictoryRewards();
    victoryListEl.innerHTML = rewards.map((t,idx) => `${idx+1}. ${t}`).join('<br>');
    victoryOverlay.classList.remove('hidden');
    function choose(k){
      // Placeholder: 选择即重开
      victoryOverlay.classList.add('hidden');
      initGame();
    }
    victoryOption1.onclick = () => choose(0);
    victoryOption2.onclick = () => choose(1);
    victoryOption3.onclick = () => choose(2);
  }

  function openTaskFor(pid, callbacks){
    const t = pickTask();
    if (!t){ if (callbacks && callbacks.success) callbacks.success(); else endTurn(); return; }
    taskTextEl.textContent = `${players[pid].name} 的任务：${t}`;
    taskOverlay.classList.remove('hidden');
    state.blockingTask = true;
    state.taskCallbacks = callbacks || null;
    updateHUD();
  }

  taskDoneBtn.addEventListener('click', () => {
    if (!state.blockingTask) return;
    closeTask();
    if (state.taskCallbacks && state.taskCallbacks.success){
      state.taskCallbacks.success();
    } else {
      // default: reward extra turn then end
      grantBonusOnce();
      endTurn();
    }
    state.taskCallbacks = null;
  });
  taskFailBtn.addEventListener('click', () => {
    if (!state.blockingTask) return;
    closeTask();
    if (state.taskCallbacks && state.taskCallbacks.fail){
      state.taskCallbacks.fail();
    } else {
      // default: penalty skip one turn
      state.skipTurns[state.turn]++;
      endTurn();
    }
    state.taskCallbacks = null;
  });
  function closeTask(){
    taskOverlay.classList.add('hidden');
    state.blockingTask = false;
    updateHUD();
  }

  // --- helpers ---
  function gridToPx(gx, gy){
    const { left, top, cell } = board.grid;
    return { x: left + gx*cell, y: top + gy*cell };
  }

  function assignRandomTasks(){
    board.taskSet = new Set();
    if (N <= 2) return;
    const cfg = getTaskConfig();
    const minIndex = 1, maxIndex = N-2; // exclude start and finish
    const candidates = [];
    for (let i=minIndex; i<=maxIndex; i++) candidates.push(i);
    // shuffle
    for (let i=candidates.length-1; i>0; i--){
      const j = Math.floor(Math.random()*(i+1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const i of candidates){
      if (board.taskSet.size >= cfg.count) break;
      let ok = true;
      for (const t of board.taskSet){
        if (Math.abs(i - t) < cfg.spacing){ ok = false; break; }
      }
      if (ok) board.taskSet.add(i);
    }
  }

  // React to config changes
  taskModeSel && taskModeSel.addEventListener('change', () => { assignRandomTasks(); draw(); });
  taskCountInput && taskCountInput.addEventListener('change', () => { assignRandomTasks(); draw(); });
  taskSpacingInput && taskSpacingInput.addEventListener('change', () => { assignRandomTasks(); draw(); });
  gridSizeInput && gridSizeInput.addEventListener('change', () => { initBoard(); initGame(); draw(); });

  function getTaskConfig(){
    let count = parseInt(taskCountInput && taskCountInput.value || TASK_COUNT, 10);
    let spacing = parseInt(taskSpacingInput && taskSpacingInput.value || 0, 10);
    if (!isFinite(count) || count < 0) count = 0;
    if (!isFinite(spacing) || spacing < 0) spacing = 0;
    const max = Math.max(0, N-2);
    count = Math.min(count, max);
    spacing = Math.min(spacing, N);
    return { count, spacing };
  }

  function getGridSize(){
    let v = parseInt(gridSizeInput && gridSizeInput.value || 11, 10);
    if (!isFinite(v)) v = 11;
    // Clamp to [7, 11]
    v = Math.max(7, Math.min(11, v));
    // Prefer odd for清晰中心点
    if (v % 2 === 0) v = (v < 11) ? v + 1 : v - 1;
    return v;
  }

  function buildPathWithBounce(startSteps, d){
    const path = [];
    let s = startSteps;
    let remaining = d;
    let reachedEnd = false;
    
    // 先前进到终点
    while (remaining > 0 && s < N-1){
      s += 1; 
      path.push(s);
      remaining -= 1;
      if (s === N-1) {
        reachedEnd = true;
      }
    }
    
    // 如果到达终点后还有剩余步数，则后退
    if (reachedEnd && remaining > 0){
      while (remaining > 0 && s > 0){
        s -= 1; 
        path.push(s);
        remaining -= 1;
      }
    }
    
    return path;
  }

  function buildRetreatPath(currentSteps, n){
    const path = [];
    let s = currentSteps;
    let remaining = n;
    while (remaining>0 && s>0){
      s -= 1; path.push(s);
      remaining -= 1;
    }
    return path;
  }

  function finalizeAfterSteps(pieceIndex, checkTask){
    const pc = state.pieces[pieceIndex];
    if (pc.stepsFromStart === N-1){
      pc.state = 'finished';
    }
    captureAt(pc.trackIndex, pc.ownerId);
    state.anim.active = false;
    state.anim.overridePos = null;
    
    // 只有当骰子点数正好到达任务格子时才触发任务
    const finalPosition = pc.stepsFromStart;
    const startPosition = state.lastMoveStart || 0;
    const diceValue = state.dice;
    
    if (checkTask && taskModeSel.value !== 'off' && board.taskSet.has(finalPosition) && !state.gameOver && 
        startPosition + diceValue === finalPosition){
      openTaskFor(state.turn, {
        success: () => { 
          // 任务完成，前进1-6随机格子，要记录起始位置以便检查任务
          const bonusSteps = 1 + Math.floor(Math.random() * 6);
          state.lastMoveStart = pc.stepsFromStart; // 记录任务后的起始位置
          state.dice = bonusSteps; // 设置骰子值为奖励步数，用于任务检查
          const bonusPath = buildPathWithBounce(pc.stepsFromStart, bonusSteps);
          if (bonusPath.length > 0) {
            startStepAnimation(pieceIndex, bonusPath, { checkTaskOnFinal: true });
          } else {
            afterMove(pc, pieceIndex, false);
          }
        },
        fail: () => {
          // 任务失败，倒退3格，要记录起始位置以便检查任务
          state.lastMoveStart = pc.stepsFromStart; // 记录任务后的起始位置
          state.dice = 3; // 设置骰子值为3，用于任务检查
          const retreat = buildRetreatPath(pc.stepsFromStart, 3);
          if (retreat.length>0){
            startStepAnimation(pieceIndex, retreat, { checkTaskOnFinal: true });
          } else {
            afterMove(pc, pieceIndex, false);
          }
        }
      });
    } else {
      afterMove(pc, pieceIndex, false);
    }
  }

  function grantBonusOnce(){
    if (!state.bonusGrantedThisRoll){
      state.bonusTurns[state.turn]++;
      state.bonusGrantedThisRoll = true;
      state.autoRollNext = true;
    }
  }

  function startStepAnimation(pieceIndex, targetStepsList, opts){
    const pc = state.pieces[pieceIndex];
    state.anim.active = true;
    state.anim.pieceIndex = pieceIndex;
    state.anim.queue = targetStepsList.slice();
    state.anim.t = 0;
    state.anim.last = performance.now();
    state.anim.launching = false;
    state.anim.checkTaskOnFinal = !!(opts && opts.checkTaskOnFinal);
    // Initialize first segment
    const from = board.ring[pc.trackIndex];
    const to = board.ring[state.anim.queue[0]];
    state.anim.fromPos = {x: from.x, y: from.y};
    state.anim.toPos = {x: to.x, y: to.y};
    state.anim.overridePos = {x: from.x, y: from.y};
    requestAnimationFrame(tickAnim);
  }

  function startAnim(pieceIndex, fromPos, toPos, launching=false){
    state.anim.active = true;
    state.anim.pieceIndex = pieceIndex;
    state.anim.queue = []; // single segment
    state.anim.t = 0;
    state.anim.last = performance.now();
    state.anim.launching = launching;
    state.anim.fromPos = {x: fromPos.x, y: fromPos.y};
    state.anim.toPos = {x: toPos.x, y: toPos.y};
    state.anim.overridePos = {x: fromPos.x, y: fromPos.y};
    requestAnimationFrame(tickAnim);
  }

  function tickAnim(now){
    if (!state.anim.active){ return; }
    const dt = Math.max(0, now - state.anim.last);
    state.anim.last = now;
    const dur = state.anim.dur;
    state.anim.t += dt / dur;
    if (state.anim.t >= 1){
      // finalize this segment
      state.anim.overridePos = {x: state.anim.toPos.x, y: state.anim.toPos.y};
      const idx = state.anim.pieceIndex;
      const pc = state.pieces[idx];
      if (state.anim.launching){
        // landing on start
        captureAt(pc.trackIndex, pc.ownerId);
        const finalPosition = pc.stepsFromStart;
        const startPosition = state.lastMoveStart || 0;
        const diceValue = state.dice;
        const isTask = taskModeSel.value !== 'off' && board.taskSet.has(finalPosition) && !state.gameOver && 
                      startPosition + diceValue === finalPosition;
        state.anim.active = false;
        state.anim.overridePos = null;
        if (isTask){
          const remaining = [];
          openTaskFor(state.turn, {
          success: () => { 
            // 任务完成，前进1-6随机格子，要记录起始位置以便检查任务
            const bonusSteps = 1 + Math.floor(Math.random() * 6);
            state.lastMoveStart = pc.stepsFromStart; // 记录任务后的起始位置
            state.dice = bonusSteps; // 设置骰子值为奖励步数，用于任务检查
            const bonusPath = buildPathWithBounce(pc.stepsFromStart, bonusSteps);
            if (bonusPath.length > 0) {
              startStepAnimation(idx, bonusPath, { checkTaskOnFinal: true });
            } else {
              afterMove(pc, idx, false);
            }
          },
            fail: () => {
              // 任务失败，倒退3格，要记录起始位置以便检查任务
              state.lastMoveStart = pc.stepsFromStart; // 记录任务后的起始位置
              state.dice = 3; // 设置骰子值为3，用于任务检查
              const retreat = buildRetreatPath(pc.stepsFromStart, 3);
              if (retreat.length>0) startStepAnimation(idx, retreat, { checkTaskOnFinal: true }); else afterMove(pc, idx, false);
            }
          });
        } else {
          afterMove(pc, idx, false);
        }
        return;
      }
      // advance piece to this tile (ring)
      if (state.anim.queue.length > 0){
        const toIdx = state.anim.queue[0];
        pc.trackIndex = toIdx;
        pc.stepsFromStart = toIdx;
      }
      // consume this step from queue
      if (state.anim.queue.length > 0) state.anim.queue.shift();
      // prepare next segment or finish
      if (state.anim.queue.length > 0){
        state.anim.t = 0;
        state.anim.fromPos = {x: state.anim.toPos.x, y: state.anim.toPos.y};
        const nextIdx = state.anim.queue[0];
        const to = board.ring[nextIdx];
        state.anim.toPos = {x: to.x, y: to.y};
        requestAnimationFrame(tickAnim);
        draw();
      } else {
        // final tile reached for this movement
        finalizeAfterSteps(idx, !!state.anim.checkTaskOnFinal);
      }
    } else {
      // interpolate position
      const t = easeInOutCubic(Math.min(1, state.anim.t));
      const x = state.anim.fromPos.x + (state.anim.toPos.x - state.anim.fromPos.x) * t;
      const y = state.anim.fromPos.y + (state.anim.toPos.y - state.anim.fromPos.y) * t;
      state.anim.overridePos = {x, y};
      draw();
      requestAnimationFrame(tickAnim);
    }
  }

  function easeInOutCubic(t){
    return t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3)/2;
  }
})();
