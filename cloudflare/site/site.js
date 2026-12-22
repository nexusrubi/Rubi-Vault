// The slider adds notes, and the galaxy forms the same way it does in the app (see formation in app/src/look.ts).
const slider = document.getElementById('notes');
const count = document.getElementById('count');
const stage = document.getElementById('stage');
const layers = [...document.querySelectorAll('.turn img')];
const NAMES = ['Just a cloud', 'Starting to swirl', 'Arms are forming', 'Almost there', 'A finished galaxy'];

function show(notes) {
  const at = Math.min(1, Math.sqrt(notes / 150)) * (layers.length - 1);
  layers.forEach((img, i) => (img.style.opacity = Math.max(0, 1 - Math.abs(at - i))));
  count.textContent = `${notes} ${notes === 1 ? 'note' : 'notes'}`;
  stage.textContent = NAMES[Math.floor(at)];
}

let intro = 0;
slider.addEventListener('input', () => {
  cancelAnimationFrame(intro);
  show(+slider.value);
});

// On arrival the galaxy forms once by itself.
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  let start = 0;
  const step = (t) => {
    start ||= t;
    const p = Math.min(1, (t - start) / 5000);
    slider.value = Math.round(1 + 149 * p * p);
    show(+slider.value);
    if (p < 1) intro = requestAnimationFrame(step);
  };
  slider.value = 1;
  show(1);
  Promise.all(layers.map((img) => img.decode().catch(() => {}))).then(() => {
    if (+slider.value === 1) intro = requestAnimationFrame(step);
  });
}
