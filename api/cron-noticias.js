export default async function handler(req, res) {
  const PROJECT_ID = 'el-vocero-portal';
  let FIREBASE_API_KEY = 'AIzaSyD1gKe-VnQLoa3OP1vlf3esYBCxoVHAFmo';

  // Lee automáticamente la clave exacta publicada en tu index.html
  try {
    const htmlRes = await fetch('https://el-vocero.vercel.app/');
    if (htmlRes.ok) {
      const htmlText = await htmlRes.text();
      const keyMatch = htmlText.match(/apiKey:\s*["']([^"']+)["']/);
      if (keyMatch && keyMatch[1]) {
        FIREBASE_API_KEY = keyMatch[1].trim();
      }
    }
  } catch {}

  const isReset = req.query?.limpiar === '1' || (req.url && req.url.includes('limpiar=1'));
  const isTrafficOnly = req.query?.transito === '1' || (req.url && req.url.includes('transito=1'));

  const LOCALITIES = [
    'Arroyo Seco',
    'Rosario',
    'General Lagos',
    'Pueblo Esther',
    'Alvear',
    'Fighiera'
  ];

  const RSS_HEADERS = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
  };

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

  const normalizeForCompare = (str = '') =>
    str
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const areTitlesSimilar = (titleA = '', titleB = '') => {
    const a = normalizeForCompare(titleA);
    const b = normalizeForCompare(titleB);
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.length >= 25 && b.includes(a.slice(0, 28))) return true;
    if (b.length >= 25 && a.includes(b.slice(0, 28))) return true;

    const stopWords = new Set([
      'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'tras', 'ante',
      'bajo', 'contra', 'segun', 'santa', 'arroyo', 'seco', 'rosario',
      'general', 'lagos', 'pueblo', 'esther', 'alvear', 'fighiera'
    ]);
    const wordsA = [...new Set(a.split(' ').filter((w) => w.length > 3 && !stopWords.has(w)))];
    const wordsB = new Set(b.split(' ').filter((w) => w.length > 3 && !stopWords.has(w)));
    if (wordsA.length === 0 || wordsB.size === 0) return false;

    let shared = 0;
    for (const w of wordsA) {
      if (wordsB.has(w)) shared++;
    }
    const minLen = Math.min(wordsA.length, wordsB.size);
    return shared >= 3 && shared / minLen >= 0.5;
  };

  const detectCategory = (text = '') => {
    const t = text.toLowerCase();
    if (/robo|polic|detenido|choque|accidente|siniestro|fiscal|juzgado|crimen|asalto|incendio|bomberos/.test(t)) return 'Policiales';
    if (/fútbol|club|torneo|campeón|deport|partido|liga|atletismo|básquet|tenis|gol/.test(t)) return 'Deportes';
    if (/econom|inflación|dólar|industria|empleo|comercio|paritaria|inversión|producción|agro|soja/.test(t)) return 'Economía';
    if (/intendente|concejo|municipal|provincia|gobernador|elecciones|ley|senado|diputados|gestión/.test(t)) return 'Política';
    if (/escuela|salud|hospital|cultura|vecinos|festival|educación|ambiente|tránsito/.test(t)) return 'Sociedad';
    return 'Locales';
  };

  const parseRssXml = (xml = '', locality = '') => {
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
    return items
      .map((match) => {
        const block = match[1];
        const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
        const rawDesc = (block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '';
        const pubDateStr = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
        const timestamp = pubDateStr ? new Date(pubDateStr).getTime() : 0;

        const cleanTitle = decodeEntities(rawTitle).replace(/\s+-\s+[^-]+$/, '').trim();
        const cleanDesc = decodeEntities(rawDesc).replace(/\s+-\s+[^-]+$/, '').trim();

        return {
          locality,
          title: cleanTitle,
          description: cleanDesc,
          timestamp: Number.isNaN(timestamp) ? 0 : timestamp
        };
      })
      .filter((item) => item.title && item.title.length > 18)
      .sort((a, b) => b.timestamp - a.timestamp);
  };

  const fetchLocalityNews = async (locality) => {
    try {
      const q1 = encodeURIComponent(`${locality} Santa Fe`);
      const url1 = `https://news.google.com/rss/search?q=${q1}&hl=es-419&gl=AR&ceid=AR:es-419`;
      const r1 = await fetch(url1, { headers: RSS_HEADERS });
      if (r1.ok) {
        const xml1 = await r1.text();
        const parsed1 = parseRssXml(xml1, locality);
        if (parsed1.length > 0) return parsed1.slice(0, 12);
      }
    } catch {}

    try {
      const q2 = encodeURIComponent(`${locality} Santa Fe Argentina`);
      const url2 = `https://www.bing.com/news/search?q=${q2}&format=rss&mkt=es-AR`;
      const r2 = await fetch(url2, { headers: RSS_HEADERS });
      if (r2.ok) {
        const xml2 = await r2.text();
        const parsed2 = parseRssXml(xml2, locality);
        if (parsed2.length > 0) return parsed2.slice(0, 12);
      }
    } catch {}

    return [];
  };

  const evaluateLiveTraffic = async () => {
    const nowTime = new Date().toLocaleTimeString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      minute: '2-digit'
    });

    let weatherCode = 0;
    try {
      const wRes = await fetch(
        'https://api.open-meteo.com/v1/forecast?latitude=-33.154&longitude=-60.508&current=weather_code,wind_speed_10m'
      );
      if (wRes.ok) {
        const wData = await wRes.json();
        weatherCode = Number(wData?.current?.weather_code || 0);
      }
    } catch {}

    const hasFog = weatherCode >= 45 && weatherCode <= 48;
    const hasHeavyRain = (weatherCode >= 63 && weatherCode <= 67) || (weatherCode >= 80 && weatherCode <= 99);

    const checkRouteRss = async (searchQuery) => {
      try {
        const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(searchQuery)}&hl=es-419&gl=AR&ceid=AR:es-419`;
        const r = await fetch(rssUrl, { headers: RSS_HEADERS });
        if (!r.ok) return null;
        const xml = await r.text();
        const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
        const cutoff = Date.now() - 16 * 60 * 60 * 1000;

        for (const m of items) {
          const block = m[1];
          const pubDateStr = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
          const ts = pubDateStr ? new Date(pubDateStr).getTime() : 0;
          if (!ts || ts < cutoff) continue;

          const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
          const clean = decodeEntities(rawTitle).replace(/\s+-\s+[^-]+$/, '').trim();
          if (/corte|choque|accidente|siniestro|desvío|demora|obra|vuelco|colisión|piquete/.test(clean.toLowerCase())) {
            return clean;
          }
        }
        return null;
      } catch {
        return null;
      }
    };

    const [rp21Incident, auIncident] = await Promise.all([
      checkRouteRss('Ruta 21 corte choque accidente tránsito Santa Fe'),
      checkRouteRss('Autopista Rosario Buenos Aires corte choque accidente Arroyo Seco')
    ]);

    let rp21 = 'Tránsito Normal';
    let rp21Detail = 'Circulación fluida y normal entre Rosario, Alvear, General Lagos, Arroyo Seco y Fighiera.';
    if (rp21Incident) {
      rp21 = /corte|piquete|desvío/.test(rp21Incident.toLowerCase()) ? 'Corte / Desvío' : 'Precaución / Demoras';
      rp21Detail = `Alerta reciente en RP 21: ${rp21Incident}.`;
    } else if (hasFog) {
      rp21 = 'Precaución • Niebla';
      rp21Detail = 'Bancos de niebla en el corredor de Ruta Provincial 21. Circular con luces bajas y distancia prudencial.';
    } else if (hasHeavyRain) {
      rp21 = 'Precaución • Lluvia';
      rp21Detail = 'Calzada húmeda por lluvias en Ruta Provincial 21. Reducir la velocidad.';
    }

    let autopista = 'Tránsito Normal';
    let autopistaDetail = 'Tránsito fluido en ambos sentidos entre Rosario, Arroyo Seco y Villa Constitución.';
    if (auIncident) {
      autopista = /corte|piquete|desvío/.test(auIncident.toLowerCase()) ? 'Corte / Desvío' : 'Demoras / Siniestro Vial';
      autopistaDetail = `Reporte vial en Autopista: ${auIncident}.`;
    } else if (hasFog) {
      autopista = 'Precaución • Niebla';
      autopistaDetail = 'Visibilidad reducida por niebla en Autopista Rosario - Buenos Aires.';
    } else if (hasHeavyRain) {
      autopista = 'Precaución • Lluvia';
      autopistaDetail = 'Calzada resbaladiza por precipitaciones en Autopista Rosario - Buenos Aires.';
    }

    return {
      autoMode: true,
      rp21,
      rp21Detail,
      autopista,
      autopistaDetail,
      updatedAt: `${nowTime} hs`
    };
  };

  try {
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
        error: authData?.error?.message || 'Error de autenticación en Firebase'
      });
    }

    const liveRoutes = await evaluateLiveTraffic();
    try {
      const cfgRes = await fetch(
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/el_vocero_config/main?key=${FIREBASE_API_KEY}`
      );
      const cfgData = cfgRes.ok ? await cfgRes.json() : {};
      const manualLocked =
        cfgData?.fields?.routesStatus?.mapValue?.fields?.autoMode?.booleanValue === false;

      if (!manualLocked) {
        await fetch(
          `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/el_vocero_config/main?updateMask.fieldPaths=routesStatus&key=${FIREBASE_API_KEY}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${idToken}`
            },
            body: JSON.stringify({
              fields: {
                routesStatus: {
                  mapValue: {
                    fields: {
                      autoMode: { booleanValue: true },
                      rp21: { stringValue: liveRoutes.rp21 },
                      rp21Detail: { stringValue: liveRoutes.rp21Detail },
                      autopista: { stringValue: liveRoutes.autopista },
                      autopistaDetail: { stringValue: liveRoutes.autopistaDetail },
                      updatedAt: { stringValue: liveRoutes.updatedAt }
                    }
                  }
                }
              }
            })
          }
        );
      }
    } catch {}

    if (isTrafficOnly) {
      return res.status(200).json({
        ok: true,
        routesStatus: liveRoutes
      });
    }

    const existingRes = await fetch(
      `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/el_vocero_articles?pageSize=300&key=${FIREBASE_API_KEY}`
    );
    const existingData = await existingRes.json();
    const existingDocs = existingData.documents || [];
    let deletedCount = 0;

    const areTitlesSimilar = (titleA = '', titleB = '') => {
      const normalize = (s) =>
        String(s || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

      const a = normalize(titleA);
      const b = normalize(titleB);
      if (!a || !b) return false;
      if (a === b) return true;
      if (a.length >= 24 && b.includes(a.slice(0, 26))) return true;
      if (b.length >= 24 && a.includes(b.slice(0, 26))) return true;

      const stopWords = new Set([
        'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'tras', 'contra',
        'santa', 'arroyo', 'seco', 'rosario', 'general', 'lagos', 'pueblo',
        'esther', 'alvear', 'fighiera', 'region', 'provincia', 'ciudad'
      ]);
      const wordsA = [...new Set(a.split(' ').filter((w) => w.length > 3 && !stopWords.has(w)))];
      const wordsB = new Set(b.split(' ').filter((w) => w.length > 3 && !stopWords.has(w)));
      if (wordsA.length === 0 || wordsB.size === 0) return false;

      let shared = 0;
      for (const w of wordsA) {
        if (wordsB.has(w)) shared++;
      }
      return shared >= 3 && shared / Math.min(wordsA.length, wordsB.size) >= 0.45;
    };

    const recentTitles = [];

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
    } else if (existingDocs.length > 0) {
      // Ordenar de la más reciente a la más antigua y eliminar copias duplicadas ya guardadas
      const sortedDocs = [...existingDocs].sort((a, b) => {
        const idA = Number(a.fields?.createdAt?.integerValue || a.fields?.id?.integerValue || 0);
        const idB = Number(b.fields?.createdAt?.integerValue || b.fields?.id?.integerValue || 0);
        return idB - idA;
      });

      const duplicateDocs = [];
      for (const doc of sortedDocs) {
        const title = doc.fields?.title?.stringValue || '';
        if (!title) continue;
        const isDup = recentTitles.some((existingTitle) => areTitlesSimilar(existingTitle, title));
        if (isDup) {
          duplicateDocs.push(doc);
        } else {
          recentTitles.push(title);
        }
      }

      if (duplicateDocs.length > 0) {
        await Promise.all(
          duplicateDocs.map((doc) =>
            fetch(`https://firestore.googleapis.com/v1/${doc.name}?key=${FIREBASE_API_KEY}`, {
              method: 'DELETE',
              headers: { 'Authorization': `Bearer ${idToken}` }
            })
          )
        );
        deletedCount = duplicateDocs.length;
      }
    }

    const feedResults = [];
    for (let i = 0; i < LOCALITIES.length; i += 2) {
      const pair = LOCALITIES.slice(i, i + 2);
      const batch = await Promise.all(pair.map((loc) => fetchLocalityNews(loc)));
      feedResults.push(...batch);
    }

    const candidates = feedResults
      .flat()
      .sort((a, b) => b.timestamp - a.timestamp);

    const freshArticles = [];
    const usedLocalities = new Set();

    for (const item of candidates) {
      if (isReset && usedLocalities.has(item.locality)) continue;

      const alreadyExists =
        recentTitles.some((t) => areTitlesSimilar(t, item.title)) ||
        freshArticles.some((f) => areTitlesSimilar(f.title, item.title));

      if (!alreadyExists) {
        freshArticles.push(item);
        usedLocalities.add(item.locality);
      }

      const limit = isReset ? LOCALITIES.length : 3;
      if (freshArticles.length >= limit) break;
    }

    if (freshArticles.length === 0) {
      return res.status(200).json({
        ok: true,
        deletedCount,
        publishedCount: 0,
        routesStatus: liveRoutes,
        message: 'El portal ya está al día con las últimas noticias.'
      });
    }

    const publishedTitles = [];

    for (let i = 0; i < freshArticles.length; i++) {
      const art = freshArticles[i];
      const articleId = Date.now() + i;
      const category = detectCategory(`${art.title} ${art.description}`);
      const pubDateObj = art.timestamp ? new Date(art.timestamp) : new Date();
      const pubLabel = pubDateObj.toLocaleString('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });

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
              docId: { stringValue: String(articleId) },
              title: { stringValue: art.title },
              subtitle: { stringValue: subtitle },
              locality: { stringValue: art.locality },
              category: { stringValue: category },
              placement: { stringValue: isReset && i === 0 ? 'hero' : 'grid' },
              author: { stringValue: 'Redacción El Vocero' },
              publishedAt: { stringValue: `${pubLabel} hs` },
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
      }
    }

    return res.status(200).json({
      ok: true,
      deletedCount,
      publishedCount: publishedTitles.length,
      published: publishedTitles,
      routesStatus: liveRoutes
    });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}