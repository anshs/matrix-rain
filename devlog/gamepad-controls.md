# Gamepad Controls: Plugging Into the Matrix

Flying through the code rain with WASD and a mouse works great, and touch controls cover mobile. Still, leaning back with an Xbox or PlayStation controller and gliding through green glyphs feels way closer to operating the Nebuchadnezzar.

I asked AI to help me add browser Gamepad API support without pulling in any extra packages. The standard W3C Gamepad mapping lines up the same button and stick indices across Xbox and PlayStation controllers, which keeps the implementation clean and portable.

First, I updated `src/utils/fps-camera.js` to export two reusable helpers: `moveCamera` and `rotateCamera`. Before this, `updateFPSCamera` always normalized the direction vector, which works for digital keys but breaks analog sticks since a gentle push would snap straight to full speed. Now vectors shorter than 1 stay proportional, and longer diagonals still get clamped so you cannot strafe faster than you fly straight. I also pre-allocated the `THREE.Euler` instance so looking around every frame does not allocate new objects inside the render loop.

Next, I created `src/utils/gamepad-controls.js` following the same setup/update/dispose pattern as the rain modules. It polls `navigator.getGamepads()` inside the existing `main.js` animation loop with no separate loop and no per-frame allocations. Button history lives in a pre-allocated `Uint8Array` so one-shot actions fire once per press instead of flickering every frame.

| Control (Xbox / PlayStation) | Action |
| --- | --- |
| Left Stick / D-pad | Fly forward, back, left, right |
| Right Stick | Look around (yaw and pitch) |
| RT / R2 or A / Cross | Fly up |
| LT / L2 or B / Circle | Fly down (or close help modal) |
| RB / R1 | Speed boost (2.5x) |
| LB / L1 | Slow precision drift (0.4x) |
| Y / Triangle | Toggle HUD |
| X / Square | Toggle full screen |
| View / Share | Toggle god mode |
| Menu / Options | Toggle help modal |

I added a radial deadzone and gentle response curves on both sticks to cancel out stick drift while keeping slow turns smooth. When a controller connects or disconnects, a small neon-green toast briefly confirms it. I also extracted `toggleGodMode`, `toggleHelpModal`, and `closeHelpModal` in `src/main.js` so keyboard and gamepad share the exact same callbacks, and updated the help modal and footer tooltip in `index.html`.

One neat thing I learned is that `gamepadconnected` only triggers after the user presses a button on the controller for privacy reasons, and the Gamepad API is strictly polling-based instead of event-driven for stick motion. Everything fits right into `requestAnimationFrame` like it was meant to be there.

There is no spoon, just two analog sticks.
