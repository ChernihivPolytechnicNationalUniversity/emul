#pragma once

const char PAGE[] PROGMEM = R"html(<!doctype html>
<html lang="en">
<meta name="viewport" content="width=device-width">
<title>ESP8266 radar</title>
<style>
  html, body { height: 100%; margin: 0; background: #03110b; color: #7dffb2; font-family: ui-monospace, monospace; overflow: hidden }
  canvas { position: absolute; inset: 0; width: 100%; height: 100% }
  #hud { position: absolute; left: 1rem; top: .75rem }
  #cm { font-size: 2.25rem; line-height: 1; text-shadow: 0 0 12px #2bff88 }
  button { position: absolute; right: 1rem; top: .75rem; padding: .5rem 1rem; border: 1px solid #2bff88; border-radius: .5rem; background: #0a2a1b; color: inherit; font: inherit; cursor: pointer }
</style>
<canvas id="view"></canvas>
<div id="hud"><div id="cm">---</div><div id="at"></div></div>
<button id="run">Stop</button>
<script>
const view = document.getElementById('view'), g = view.getContext('2d')
const cm = document.getElementById('cm'), at = document.getElementById('at'), run = document.getElementById('run')
let scan = { angle: 90, step: 5, range: 200, sweeping: true, cm: [] }, beam = 90
async function poll() {
  try {
    scan = await (await fetch('/scan')).json()
    const now = scan.cm[Math.round(scan.angle / scan.step)]
    cm.textContent = now ? now + ' cm' : 'clear'
    at.textContent = scan.angle + '\u00b0'
    run.textContent = scan.sweeping ? 'Stop' : 'Sweep'
  } catch (e) {}
  setTimeout(poll, 250)
}
run.onclick = () => fetch('/toggle', { method: 'POST' })
function draw() {
  const w = view.width = innerWidth, h = view.height = innerHeight
  const x = w / 2, y = h - 12, r = Math.min(w / 2 - 16, h - 24)
  const point = (deg, far) => [x - Math.cos(deg * Math.PI / 180) * far, y - Math.sin(deg * Math.PI / 180) * far]
  beam += (scan.angle - beam) * .12
  g.strokeStyle = '#1b6b43'
  for (let i = 1; i <= 4; i++) { g.beginPath(); g.arc(x, y, r * i / 4, Math.PI, 0); g.stroke() }
  for (let a = 0; a <= 180; a += 30) { g.beginPath(); g.moveTo(x, y); g.lineTo(...point(a, r)); g.stroke() }
  for (let i = 0; i < 24; i++) {
    g.strokeStyle = `rgba(43,255,136,${.5 * (1 - i / 24)})`
    g.lineWidth = 3
    g.beginPath(); g.moveTo(x, y); g.lineTo(...point(beam - i * .6 * (scan.back ? -1 : 1), r)); g.stroke()
  }
  g.lineWidth = 1
  scan.cm.forEach((far, i) => {
    if (!far || far > scan.range) return
    const [bx, by] = point(i * scan.step, r * far / scan.range)
    g.fillStyle = far <= 40 ? '#ff5a4d' : far <= 90 ? '#ffd84a' : '#5dffa6'
    g.shadowColor = g.fillStyle; g.shadowBlur = 16
    g.beginPath(); g.arc(bx, by, 5, 0, 7); g.fill()
    g.shadowBlur = 0
  })
  requestAnimationFrame(draw)
}
poll(); draw()
</script>
</html>)html";
