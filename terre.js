// La Terre qui tourne, en WebGL 2 sans bibliothèque. Un tour en 8 minutes.
// Sans WebGL 2, l'image fixe img/terre.webp (fond de #terre) reste affichée.
{
  const TOUR = 480, DEPART = 15, IMAGES_PAR_S = 30;
  const toile = document.querySelector('#terre canvas');
  const gl = toile.getContext('webgl2', {alpha: true, premultipliedAlpha: true, antialias: false});

  const VS = `#version 300 es
  in vec2 p; out vec2 v; void main(){ v = p; gl_Position = vec4(p, 0., 1.); }`;
  const FS = `#version 300 es
  precision highp float;
  in vec2 v; out vec4 o;
  uniform sampler2D jour, masques;
  uniform float lon, px;
  const float PI = 3.14159265, R = .86;
  const vec3 L = normalize(vec3(-.62, .42, .66));
  mat3 rz(float a){ float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }
  // Coordonnées sur la carte. À la couture (180°), fract saute de 1 : on garde la plus petite des deux
  // dérivées. Ne jamais dériver après ce choix : il peut différer entre pixels voisins (points sur iPhone).
  float petit(float a, float b){ return abs(a) < abs(b) ? a : b; }
  vec4 carte(sampler2D t, vec3 n, float l){
    float a = atan(n.x, n.z) / (2. * PI) + l, y = .5 - asin(clamp(n.y, -1., 1.)) / PI;
    float a1 = fract(a), a2 = fract(a + .5);
    vec2 dx = vec2(petit(dFdx(a1), dFdx(a2)), dFdx(y));
    vec2 dy = vec2(petit(dFdy(a1), dFdy(a2)), dFdy(y));
    return textureGrad(t, vec2(a2, y), dx, dy);
  }
  void main(){
    vec2 q = v / R; float d = length(q);
    vec3 n = vec3(q, sqrt(max(0., 1. - d * d)));
    float bord = 1. - smoothstep(1. - 1.5 * px / R, 1., d);
    vec3 g = rz(-.41) * n;                       // axe incliné de 23,4°
    float soleil = dot(n, L);
    vec3 sol = pow(carte(jour, g, lon).rgb, vec3(1.9));
    sol *= 1. - .5 * smoothstep(.06, .4, sol.b - sol.r);      // hauts-fonds moins vifs
    vec4 m = carte(masques, g, lon);
    vec4 ombre = carte(masques, normalize(g + rz(-.41) * L * .012), lon + .004);
    float nuage = carte(masques, g, lon + .004).r;
    nuage = smoothstep(.12, .95, nuage);
    float mer = smoothstep(.02, .12, sol.b - sol.r) * (1. - smoothstep(.25, .5, sol.g));
    float jourNuit = smoothstep(-.12, .28, soleil);
    float lum = max(soleil, 0.);
    vec3 c = sol * (1. - .45 * smoothstep(.2, .9, ombre.r)) * lum * 1.9;
    c += mer * vec3(1., .86, .66) * pow(max(dot(reflect(-L, n), vec3(0., 0., 1.)), 0.), 34.) * .38;
    c = mix(c, vec3(.96, .98, 1.) * (lum * 1.12 + .004), nuage * .92);
    c += vec3(1., .66, .32) * pow(smoothstep(.16, 1., m.g), 1.3) * 1.9 * (1. - jourNuit) * (1. - nuage * .7);
    float limbe = pow(1. - n.z, 3.2);
    c += vec3(.22, .5, 1.) * limbe * (smoothstep(-.25, .6, soleil) * .95 + .006);
    c = pow(c / (1. + c * .22), vec3(1. / 2.1));
    // Atmosphère au-delà du bord, plus forte côté soleil
    float h = max(d - 1., 0.) / (1. / R - 1.);
    float halo = pow(max(1. - h, 0.), 5.) * smoothstep(-.75, .75, dot(normalize(q + 1e-5), normalize(L.xy))) * .62;
    vec3 ch = vec3(.32, .62, 1.) * halo;
    o = vec4(mix(ch, c, bord), mix(halo * .55, 1., bord));
  }`;

  const demarrer = async () => {
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    const u = nom => gl.getUniformLocation(prog, nom);

    const images = await Promise.all(['/img/terre-jour.webp', '/img/terre-masques.webp'].map(async src => {
      const i = new Image(); i.src = src; await i.decode(); return i;
    }));
    images.forEach((img, k) => {
      gl.activeTexture(gl.TEXTURE0 + k);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    });
    gl.uniform1i(u('jour'), 0); gl.uniform1i(u('masques'), 1);
    const lon = u('lon'), px = u('px');

    let dernier = -1e9;
    const dessiner = t => {
      const cote = Math.min(1600, Math.round(toile.clientWidth * Math.min(devicePixelRatio, 2)));
      if (toile.width !== cote) { toile.width = toile.height = cote; gl.viewport(0, 0, cote, cote); }
      gl.uniform1f(px, 2 / cote);
      gl.uniform1f(lon, ((DEPART / 360 - t / 1000 / TOUR) % 1 + 1) % 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const calme = matchMedia('(prefers-reduced-motion:reduce)');
    const boucle = t => {
      requestAnimationFrame(boucle);
      if (t - dernier < 1000 / IMAGES_PAR_S - 2) return;
      dernier = t;
      dessiner(calme.matches ? 0 : t);
    };
    dessiner(0);
    document.getElementById('terre').classList.add('vive');
    requestAnimationFrame(boucle);
  };
  if (gl) demarrer().catch(e => console.warn('Terre animée indisponible', e));

  // Étoiles : dessinées une fois par taille de fenêtre, toujours les mêmes
  const ciel = document.getElementById('etoiles');
  const semer = () => {
    const e = Math.min(devicePixelRatio, 2), l = innerWidth, h = innerHeight;
    ciel.width = l * e; ciel.height = h * e;
    const c = ciel.getContext('2d'); c.scale(e, e);
    let g = 7; const alea = () => (g = (g * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < l * h / 2600; k++) {
      const r = .35 + alea() ** 7 * 1.1, teinte = alea();
      c.fillStyle = `rgba(${teinte < .2 ? '255,214,180' : teinte < .5 ? '180,212,255' : '255,255,255'},${.2 + alea() * .65})`;
      c.beginPath(); c.arc(alea() * l, alea() * h, r, 0, 7); c.fill();
    }
  };
  semer(); addEventListener('resize', semer);
}
