export default async function handler(req, res) {
  const PROJECT_ID = 'el-vocero-portal';
  const isReset = req.query?.limpiar === '1' || (req.url && req.url.includes('limpiar=1'));

  const LOCALITIES = [
    'Arroyo Seco',
    'Rosario',
    'General Lagos',
    'Pueblo Esther',
    'Alvear',
    'Fighiera'
  ];

  const decodeEntities = (str = '') =>
    str
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const detectCategory = (text = '') => {
    const t = text.toLowerCase();
    if (/robo|polic|detenido|choque|accidente|siniestro|fiscal|juzgado|crimen|asalto|incendio|bomberos/.test(t)) return 'Policiales';
    if (/fútbol|club|torneo|campeón|deport|partido|liga|atletismo|básquet|tenis|gol/.test(t)) return 'Deportes';
    if (/econom|inflación|dólar|industria|empleo|comercio|paritaria|inversión|producción|agro|soja/.test(t)) return 'Economía';
    if (/intendente|concejo|municipal|provincia|gobernador|elecciones|ley|senado|diputados|gestión/.test(t)) return 'Política';
    if (/escuela|salud|hospital|cultura|vecinos|festival|educación|ambiente|tránsito/.test(t)) return 'Sociedad';
    return 'Locales';
  };

  try {
    // 0. Extraer la apiKey exacta directamente desde tu index.html publicado
    let FIREBASE_API_KEY = '';
    const sources = [
      'https://el-vocero.vercel.app/',
      'https://raw.githubusercontent.com/desarrolladorweb26-cell/el-vocero/main/index.html'
    ];

    for (const url of sources) {
      try {
        const htmlRes = await fetch(url);
        if (htmlRes.ok) {
          const html = await htmlRes.text();
          const match = html.match(/apiKey:\s*["']([^"']+)["']/);
          if (match && match[1]) {
            FIREBASE_API_KEY = match[1].trim();
            break;
          }
        }
      } catch {
        // Probar siguiente origen
      }
    }

    if (!FIREBASE_API_KEY) {
      return res.status(500).json({
        ok: false,
        error: 'No se encontró la apiKey en index.html. Verificá que esté guardada en GitHub.'
      });
    }

    // 1. Autenticar de forma anónima en Firebase
    const authRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FIREBASE_API_KEY}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Referer': 'https://el-vocero.vercel.app/'
        },
        body: JSON.stringify({ returnSecureToken: true })
      }
    );
    const authData = await authRes.json();
    const idToken = authData.idToken;

    if (!idToken) {
      return res.status(500).json({
        ok: false,
        error: authData?.error?.message || 'Error de autenticación en Firebase',
        detalle: authData
      });
    }

    // 2. Leer noticias existentes (y borrar todas si se pidió ?limpiar=1)
    const existingRes = await fetch(
      `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/el_vocero_articles?pageSize=200&key=${FIREBASE_API_KEY}`
    );
    const existingData = await existingRes.json();
    const existingDocs = existingData.documents || [];
    let deletedCount = 0;

    if (isReset && existingDocs.length > 0) {
      await Promise.all(
        existingDocs.map((doc) =>
          fetch(`https://firestore.googleapis.com/v1/${doc.name}?key=${FIREBASE_API_KEY}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${idToken}` }
          })
        )
      );
      deletedCount = existingDocs.length;
    }

    const recentTitles = isReset
      ? []
      : existingDocs.map((doc) => doc.fields?.title?.stringValue || '').filter(Boolean);

    // 3. Buscar noticias reales recientes de las 6 ciudades
    const feedResults = await Promise.all(
      LOCALITIES.map(async (locality) => {
        try {
          const query = encodeURIComponent(`"${locality}" Santa Fe`);
          const rssUrl = `https://news.google.com/rss/search?q=${query}&hl=es-419&gl=AR&ceid=AR:es-419`;
          const response = await fetch(rssUrl);
          if (!response.ok) return [];
          const xml = await response.text();

          const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 4);
          return items.map((match) => {
            const block = match[1];
            const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
            const rawDesc = (block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '';

            const cleanTitle = decodeEntities(rawTitle).replace(/\s+-\s+[^-]+$/, '').trim();
            const cleanDesc = decodeEntities(rawDesc).replace(/\s+-\s+[^-]+$/, '').trim();

            return {
              locality,
              title: cleanTitle,
              description: cleanDesc
            };
          });
        } catch {
          return [];
        }
      })
    );

    const candidates = feedResults
      .flat()
      .filter((item) => item.title && item.title.length > 20);

    // Filtrar noticias nuevas (si es limpieza total, toma 1 noticia fresca por cada ciudad)
    const freshArticles = [];
    const usedLocalities = new Set();

    for (const item of candidates) {
      if (isReset && usedLocalities.has(item.locality)) continue;

      const prefix = item.title.toLowerCase().slice(0, 42);
      const alreadyExists =
        recentTitles.some((t) => t.toLowerCase().includes(prefix)) ||
        freshArticles.some((f) => f.title.toLowerCase().includes(prefix));

      if (!alreadyExists) {
        freshArticles.push(item);
        usedLocalities.add(item.locality);
      }

      const limit = isReset ? LOCALITIES.length : 2;
      if (freshArticles.length >= limit) break;
    }

    if (freshArticles.length === 0) {
      return res.status(200).json({
        ok: true,
        deletedCount,
        publishedCount: 0,
        message: 'El portal ya está al día con las últimas noticias.'
      });
    }

    // 4. Guardar las noticias nuevas en Firestore (sin imagen genérica)
    const nowTime = new Date().toLocaleTimeString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      minute: '2-digit'
    });

    const publishedTitles = [];

    for (let i = 0; i < freshArticles.length; i++) {
      const art = freshArticles[i];
      const articleId = Date.now() + i;
      const category = detectCategory(`${art.title} ${art.description}`);
      const subtitle =
        art.description && art.description.length > 25 && art.description !== art.title
          ? art.description.slice(0, 180)
          : `Información actualizada sobre los acontecimientos más relevantes de ${art.locality} y la región.`;

      const paragraphs = [
        art.description && art.description.length > 30 ? art.description : art.title,
        `La cobertura informativa en ${art.locality} continúa en desarrollo a través de la redacción regional de El Vocero, con seguimiento permanente de los temas de interés para los vecinos del Cordón Sur.`
      ];

      const saveRes = await fetch(
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/el_vocero_articles/${articleId}?key=${FIREBASE_API_KEY}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`
          },
          body: JSON.stringify({
            fields: {
              id: { integerValue: String(articleId) },
              title: { stringValue: art.title },
              subtitle: { stringValue: subtitle },
              locality: { stringValue: art.locality },
              category: { stringValue: category },
              placement: { stringValue: isReset && i === 0 ? 'hero' : 'grid' },
              author: { stringValue: 'Redacción El Vocero' },
              publishedAt: { stringValue: `Hoy ${nowTime} hs` },
              createdAt: { integerValue: String(articleId) },
              views: { integerValue: '1' },
              image: { stringValue: '' },
              content: {
                arrayValue: {
                  values: paragraphs.map((p) => ({ stringValue: String(p) }))
                }
              }
            }
          })
        }
      );

      if (saveRes.ok) {
        publishedTitles.push(`${art.locality}: ${art.title}`);
      } else {
        const errText = await saveRes.text();
        return res.status(500).json({ ok: false, error: 'Error al guardar en Firestore', detalle: errText });
      }
    }

    return res.status(200).json({
      ok: true,
      deletedCount,
      publishedCount: publishedTitles.length,
      published: publishedTitles
    });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}
