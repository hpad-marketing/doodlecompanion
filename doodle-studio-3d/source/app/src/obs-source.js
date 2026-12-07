const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
let version = '';

function clear() {
  if (version) ctx.clearRect(0, 0, canvas.width, canvas.height);
  version = '';
}

async function refresh() {
  let delay = 33;
  try {
    const response = await fetch(`/obs-frame?after=${version}`, { cache: 'no-store' });
    if (response.status === 204) {
      clear();
      delay = 250;
    } else if (response.status === 200) {
      const image = await createImageBitmap(await response.blob());
      try {
        if (canvas.width !== image.width) canvas.width = image.width;
        if (canvas.height !== image.height) canvas.height = image.height;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        version = response.headers.get('x-frame-version') || '';
      } finally {
        image.close();
      }
    } else if (response.status !== 304) {
      clear();
      delay = 500;
    }
  } catch {
    clear();
    delay = 500;
  } finally {
    setTimeout(refresh, delay);
  }
}
refresh();
