import * as cheerio from 'cheerio';
import { createClient } from '@supabase/supabase-js';
import { ZingMp3 } from 'zingmp3-api-full';
import NCT from 'nhaccuatui-api-full';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

const KEYWORDS = [
  'uprize', 'cường bạch', 'phúc nguyên', 'lâm anh',
  'đức duy', 'wonbi', 'duy lân', 'long hoàng'
];

function isUprize(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return KEYWORDS.some(kw => lower.includes(kw));
}

// 1. Cào Kworb (Spotify, Apple Music, YouTube)
async function scrapeKworb(url, platform, chartType, hasMetric = false) {
  try {
    const res = await fetch(url);
    const html = await res.text();
    const $ = cheerio.load(html);
    const items = [];

    $('table tbody tr').each((_, row) => {
      const cols = $(row).find('td');
      if (cols.length < 3) return;
      const rank = parseInt($(cols[0]).text().trim(), 10);
      const artistAndTitle = $(cols[2]).text().trim();

      if (!isNaN(rank) && isUprize(artistAndTitle)) {
        const parts = artistAndTitle.split(' - ');
        items.push({
          platform,
          chart_type: chartType,
          artist_name: parts[0]?.trim() || 'UPRIZE',
          song_title: parts.slice(1).join(' - ').trim() || artistAndTitle,
          rank,
          metric: hasMetric && cols[6] ? $(cols[6]).text().trim() : null
        });
      }
    });
    return items;
  } catch (e) {
    console.error(`Lỗi ${platform}:`, e.message);
    return [];
  }
}

// 2. Lấy Zing MP3 Realtime
async function scrapeZing() {
  try {
    const data = await ZingMp3.getChartHome();
    const list = data?.data?.RTChart?.items || [];
    const items = [];
    list.forEach((song, index) => {
      const artist = song.artistsNames || '';
      if (isUprize(artist) || isUprize(song.title)) {
        items.push({
          platform: 'Zing MP3',
          chart_type: '#zingchart Realtime',
          artist_name: artist,
          song_title: song.title,
          rank: index + 1,
          metric: null
        });
      }
    });
    return items;
  } catch (e) {
    console.error('Lỗi Zing MP3:', e.message);
    return [];
  }
}

// 3. Lấy NhacCuaTui (NCT)
async function scrapeNCT() {
  try {
    const data = await NCT.getChart();
    const list = data?.ranking?.song || [];
    const items = [];
    list.forEach((song, index) => {
      const artist = song.artists?.map(a => a.name).join(', ') || '';
      if (isUprize(artist) || isUprize(song.title)) {
        items.push({
          platform: 'NCT',
          chart_type: 'BXH Nhạc Việt',
          artist_name: artist,
          song_title: song.title,
          rank: index + 1,
          metric: null
        });
      }
    });
    return items;
  } catch (e) {
    console.error('Lỗi NCT:', e.message);
    return [];
  }
}

async function run() {
  const batchId = new Date().toISOString();

  // Lấy dữ liệu lần quét gần nhất để tính tăng/giảm hạng
  const { data: prevData } = await supabase
    .from('uprize_charts')
    .select('*')
    .order('recorded_at', { ascending: false })
    .limit(50);

  const results = [
    ...(await scrapeKworb('https://kworb.net/spotify/country/vn_daily.html', 'Spotify', 'Top 200 Daily VN', true)),
    ...(await scrapeKworb('https://kworb.net/charts/apple_s/vn.html', 'Apple Music', 'Top Songs VN')),
    ...(await scrapeKworb('https://kworb.net/charts/apple_a/vn.html', 'Apple Music', 'Top Albums VN')),
    ...(await scrapeKworb('https://kworb.net/youtube/insights/vn.html', 'YouTube', 'Top Songs VN')),
    ...(await scrapeZing()),
    ...(await scrapeNCT())
  ];

  // Tính toán độ chênh lệch hạng
  const finalRecords = results.map(item => {
    const prevMatch = prevData?.find(
      p => p.platform === item.platform &&
           p.chart_type === item.chart_type &&
           p.song_title.toLowerCase() === item.song_title.toLowerCase()
    );

    let rank_change = 'NEW';
    if (prevMatch) {
      const diff = prevMatch.rank - item.rank;
      if (diff > 0) rank_change = `+${diff}`;
      else if (diff < 0) rank_change = `${diff}`;
      else rank_change = '-';
    }

    return { ...item, rank_change, batch_id: batchId };
  });

  if (finalRecords.length > 0) {
    await supabase.from('uprize_charts').insert(finalRecords);
    console.log(`Đã lưu ${finalRecords.length} mục vào Supabase.`);
  } else {
    console.log('Không có bài nào lọt top trong đợt quét này.');
  }
}

run();
