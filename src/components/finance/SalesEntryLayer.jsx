"use client";
// src/components/finance/SalesEntryLayer.jsx
// Alur: pilih BRAND -> isi tiap kanal. Basis input = UANG DITERIMA (angka bersih di aplikasi merchant).
// Rekap harian tetap satu angka gabungan semua brand; brand hanya penanda untuk analisis nanti.
// Omzet kotor & komisi opsional: bila kosong, server memperkirakan dan menandai "estimasi".
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, ConfigProvider, InputNumber, Input, Modal, Segmented, Skeleton, Tag, message } from "antd";
import { Icon } from "@iconify/react/dist/iconify.js";
import { financeApi } from "@/lib/financeApi";
import VoidModal from "@/components/finance/VoidModal";
import {
  BRAND, CHANNEL_META, CHANNEL_ORDER, addDays, compact, dayName, errMsg, fmtDate,
  moneyInputProps, num, rupiah, todayWIB,
} from "@/utils/financeFormat";

const HISTORY_DAYS = 14;
const EMPTY = { net: null, orders: null, gross: null, ratePct: null };
const BRAND_KEY = "fin.salesBrand";
const isSet = (v) => v !== null && v !== undefined;
const pct = (r) => Math.round(Number(r) * 10000) / 100; // 0.22 -> 22

// Ingat brand terakhir yang dipakai (hanya kenyamanan; aman bila storage tidak tersedia)
const readBrand = () => {
  try {
    return localStorage.getItem(BRAND_KEY);
  } catch {
    return null;
  }
};
const writeBrand = (v) => {
  try {
    localStorage.setItem(BRAND_KEY, v);
  } catch {
    /* abaikan */
  }
};

// Perkiraan tampilan saja (server yang menyimpan hitungan resmi): kotor = bersih / (1 - komisi)
const estimateGross = (net, rate) => (rate >= 1 ? net : Math.round(net / (1 - rate)));

const SalesEntryLayer = () => {
  const today = todayWIB();
  const [date, setDate] = useState(today);
  const [brands, setBrands] = useState([]);
  const [brand, setBrand] = useState(null); // kode brand terpilih
  const [channels, setChannels] = useState([]);
  const [daySales, setDaySales] = useState([]); // semua rekap hari itu, semua brand
  const [existing, setExisting] = useState({}); // code kanal -> sale (brand terpilih)
  const [form, setForm] = useState({});
  const [open, setOpen] = useState({});
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [voiding, setVoiding] = useState(null);

  useEffect(() => {
    Promise.all([financeApi.channels(), financeApi.brands()])
      .then(([chs, brs]) => {
        setChannels(
          chs
            .filter((c) => c.isActive)
            .sort((a, b) => CHANNEL_ORDER.indexOf(a.code) - CHANNEL_ORDER.indexOf(b.code))
        );
        setBrands(brs);
        const saved = readBrand();
        setBrand(brs.some((b) => b.code === saved) ? saved : brs[0]?.code ?? null);
      })
      .catch((e) => setError(errMsg(e)));
  }, []);

  // Ambil semua rekap hari itu (semua brand) agar total gabungan dan penanda tiap brand akurat
  const loadDay = useCallback(async (d) => {
    setLoading(true);
    setError("");
    try {
      setDaySales(await financeApi.sales({ startDate: d, endDate: d }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const s = await financeApi.salesSummary({
        startDate: addDays(todayWIB(), -(HISTORY_DAYS - 1)),
        endDate: todayWIB(),
      });
      setHistory(s.trend);
    } catch {
      /* riwayat hanya pelengkap */
    }
  }, []);

  useEffect(() => {
    loadDay(date);
  }, [date, loadDay]);
  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Isian form diturunkan dari rekap tersimpan milik brand terpilih
  useEffect(() => {
    if (!brand) return;
    const map = {};
    const f = {};
    const o = {};
    for (const s of daySales) {
      if (s.brand?.code !== brand) continue;
      const online = s.channel.isOnline;
      const customRate =
        s.isGrossEstimated && Math.abs(Number(s.commissionRate) - Number(s.channel.commissionRate)) > 1e-6;
      map[s.channel.code] = s;
      f[s.channel.code] = {
        net: Number(s.netReceived),
        orders: s.orderCount,
        gross: online && !s.isGrossEstimated ? Number(s.grossSales) : null,
        ratePct: customRate ? pct(s.commissionRate) : null,
      };
      o[s.channel.code] = online && (!s.isGrossEstimated || customRate);
    }
    setExisting(map);
    setForm(f);
    setOpen(o);
  }, [daySales, brand]);

  const setField = (code, key, value) =>
    setForm((prev) => ({ ...prev, [code]: { ...(prev[code] || EMPTY), [key]: value } }));

  const rowState = (c) => {
    const f = form[c.code] || EMPTY;
    const ex = existing[c.code];
    const filled = isSet(f.net);
    const online = c.isOnline;
    const exGross = ex && online && !ex.isGrossEstimated ? Number(ex.grossSales) : null;
    const customRate =
      ex && ex.isGrossEstimated && Math.abs(Number(ex.commissionRate) - Number(c.commissionRate)) > 1e-6
        ? pct(ex.commissionRate)
        : null;
    const changed = ex
      ? Number(ex.netReceived) !== Number(f.net) ||
        ex.orderCount !== Number(f.orders || 0) ||
        (online && (exGross !== (isSet(f.gross) ? Number(f.gross) : null) || customRate !== (isSet(f.ratePct) ? Number(f.ratePct) : null)))
      : filled;

    let preview = null;
    if (filled && online) {
      const net = Number(f.net);
      if (isSet(f.gross)) {
        const gross = Number(f.gross);
        preview = gross < net
          ? { bad: "Omzet kotor tidak boleh lebih kecil dari uang diterima" }
          : { text: `Komisi nyata ${rupiah(gross - net)} (${gross > 0 ? (((gross - net) / gross) * 100).toFixed(1) : 0}%)` };
      } else {
        const rate = isSet(f.ratePct) ? Number(f.ratePct) / 100 : Number(c.commissionRate);
        preview = { text: `Omzet ± ${rupiah(estimateGross(net, rate))} (estimasi, komisi ${(rate * 100).toFixed(0)}%)` };
      }
    }
    return { f, ex, filled, changed, preview };
  };

  const rows = channels.map((c) => ({ c, ...rowState(c) }));
  const invalid = rows.some((r) => r.preview?.bad);
  const pending = rows.filter((r) => r.filled && r.changed);
  const totalNet = rows.reduce((a, r) => a + (r.filled ? Number(r.f.net) : 0), 0);
  const totalOrders = rows.reduce((a, r) => a + (r.filled ? Number(r.f.orders || 0) : 0), 0);
  const totalGross = rows.reduce((a, r) => {
    if (!r.filled) return a;
    const net = Number(r.f.net);
    if (!r.c.isOnline) return a + net;
    if (isSet(r.f.gross)) return a + Number(r.f.gross);
    const rate = isSet(r.f.ratePct) ? Number(r.f.ratePct) / 100 : Number(r.c.commissionRate);
    return a + estimateGross(net, rate);
  }, 0);

  // Total tersimpan per brand (untuk label tab) dan gabungan brand lain
  const brandTotals = useMemo(() => {
    const t = {};
    for (const s of daySales) {
      const k = s.brand?.code;
      if (k) t[k] = (t[k] || 0) + Number(s.netReceived);
    }
    return t;
  }, [daySales]);
  const otherBrandsNet = daySales
    .filter((s) => s.brand?.code !== brand)
    .reduce((a, s) => a + Number(s.netReceived), 0);
  const allBrandsNet = otherBrandsNet + totalNet;
  const brandName = brands.find((b) => b.code === brand)?.name ?? "";

  const changeBrand = (code) => {
    if (code === brand) return;
    const doSwitch = () => {
      setBrand(code);
      writeBrand(code);
    };
    if (pending.length > 0) {
      Modal.confirm({
        title: "Ada isian belum disimpan",
        content: `Beralih dari ${brandName} akan membuang isian yang belum disimpan.`,
        okText: "Buang dan beralih",
        cancelText: "Tetap di sini",
        centered: true,
        onOk: doSwitch,
      });
    } else {
      doSwitch();
    }
  };

  // Susun payload: kotor ATAU komisi (tidak keduanya)
  const buildPayload = (r) => {
    const { c, f } = r;
    const body = { netReceived: Number(f.net), orderCount: Number(f.orders || 0) };
    if (c.isOnline) {
      if (isSet(f.gross)) body.grossSales = Number(f.gross);
      else if (isSet(f.ratePct)) body.commissionRate = Number(f.ratePct) / 100;
    }
    return body;
  };
  const buildUpdate = (r) => {
    const { c, f } = r;
    const body = { netReceived: Number(f.net), orderCount: Number(f.orders || 0) };
    if (c.isOnline) {
      if (isSet(f.gross)) body.grossSales = Number(f.gross);
      else {
        body.grossSales = null; // kembali ke estimasi
        body.commissionRate = isSet(f.ratePct) ? Number(f.ratePct) / 100 : null;
      }
    }
    return body;
  };

  const save = async () => {
    if (pending.length === 0 || saving || invalid || !brand) return;
    setSaving(true);
    const results = await Promise.allSettled(
      pending.map((r) =>
        r.ex
          ? financeApi.updateSale(r.ex.id, buildUpdate(r))
          : financeApi.createSale({ salesDate: date, channel: r.c.code, brand, ...buildPayload(r) })
      )
    );
    const failed = results
      .map((res, i) => (res.status === "rejected" ? `${pending[i].c.name}: ${errMsg(res.reason)}` : null))
      .filter(Boolean);
    const okCount = results.length - failed.length;

    if (okCount > 0) message.success(`${okCount} rekap ${brandName} tersimpan`);
    if (failed.length) message.error(failed.join(" | "), 6);

    await Promise.all([loadDay(date), loadHistory()]);
    setSaving(false);
  };

  const confirmVoid = async (reason) => {
    await financeApi.voidSale(voiding.id, reason);
    message.success("Rekap dibatalkan");
    await Promise.all([loadDay(date), loadHistory()]);
  };

  const historyRows = useMemo(() => {
    const byDate = Object.fromEntries(history.map((h) => [h.date, h]));
    return Array.from({ length: HISTORY_DAYS }, (_, i) => {
      const d = addDays(todayWIB(), -i);
      return { date: d, ...(byDate[d] || {}), recorded: !!byDate[d] };
    });
  }, [history]);
  const missingCount = historyRows.filter((h) => !h.recorded).length;

  const brandOptions = brands.map((b) => ({
    value: b.code,
    label: (
      <div style={{ lineHeight: 1.25, padding: "2px 2px" }}>
        <div className='fw-semibold'>{b.name}</div>
        <div style={{ fontSize: 11, opacity: 0.75 }}>
          {brandTotals[b.code] !== undefined ? `Rp ${compact(brandTotals[b.code])}` : "belum ada"}
        </div>
      </div>
    ),
  }));

  return (
    <ConfigProvider theme={{ token: { colorPrimary: BRAND } }}>
      <div className='row g-3'>
        <div className='col-12 col-xl-7'>
          <div className='card radius-12 border shadow-sm'>
            <div className='card-body p-16 p-md-24'>
              <div className='d-flex flex-wrap align-items-center gap-2 mb-16'>
                <h6 className='fw-semibold mb-0 me-auto'>Rekap Penjualan Harian</h6>
                <Button aria-label='Hari sebelumnya' icon={<Icon icon='mdi:chevron-left' />} onClick={() => setDate(addDays(date, -1))} />
                <Input
                  type='date'
                  value={date}
                  max={today}
                  onChange={(e) => e.target.value && setDate(e.target.value)}
                  style={{ width: 160 }}
                />
                <Button aria-label='Hari berikutnya' icon={<Icon icon='mdi:chevron-right' />} disabled={date >= today} onClick={() => setDate(addDays(date, 1))} />
                {date !== today && <Button onClick={() => setDate(today)}>Hari ini</Button>}
              </div>

              <div className='text-secondary-light mb-12'>
                {dayName(date)}, {fmtDate(date)}
                {date === today && " (hari ini)"}
              </div>

              {error && <Alert type='error' showIcon message={error} className='mb-16' />}

              {brands.length > 0 && (
                <div className='mb-16'>
                  <div className='text-secondary-light text-sm mb-4'>Pilih brand</div>
                  <Segmented block value={brand} onChange={changeBrand} options={brandOptions} />
                </div>
              )}

              {(loading && channels.length === 0) || !brand ? (
                <Skeleton active />
              ) : (
                <>
                  <div className='d-flex flex-column gap-3'>
                    {rows.map(({ c, f, ex, filled, changed, preview }) => {
                      const meta = CHANNEL_META[c.code] || { icon: "mdi:cash", color: BRAND };
                      return (
                        <div key={c.code} className='border radius-12 p-12' style={{ borderLeft: `6px solid ${meta.color}` }}>
                          <div className='d-flex align-items-center gap-2 mb-8'>
                            <Icon icon={meta.icon} style={{ fontSize: 22, color: meta.color }} />
                            <b>{c.name}</b>
                            {ex && !changed && <Tag color='success' className='ms-1'>Tersimpan</Tag>}
                            {ex && changed && <Tag color='warning' className='ms-1'>Belum disimpan</Tag>}
                            {!ex && filled && <Tag color='processing' className='ms-1'>Baru</Tag>}
                            {ex && (
                              <Button size='small' danger type='text' className='ms-auto' onClick={() => setVoiding({ ...ex, name: c.name })}>
                                Batalkan
                              </Button>
                            )}
                          </div>
                          <div className='row g-2'>
                            <div className='col-7'>
                              <InputNumber
                                {...moneyInputProps}
                                size='large'
                                addonBefore='Rp'
                                value={f.net}
                                placeholder={c.isOnline ? "Uang diterima" : "Penjualan"}
                                inputMode='numeric'
                                onChange={(v) => setField(c.code, "net", v)}
                                disabled={loading}
                              />
                            </div>
                            <div className='col-5'>
                              <InputNumber
                                min={0}
                                precision={0}
                                size='large'
                                style={{ width: "100%" }}
                                value={f.orders}
                                placeholder='Jml order'
                                inputMode='numeric'
                                onChange={(v) => setField(c.code, "orders", v)}
                                disabled={loading}
                              />
                            </div>
                          </div>

                          {c.isOnline && (
                            <>
                              {preview?.bad && <div className='text-danger-main text-sm mt-8'>{preview.bad}</div>}
                              {preview?.text && <div className='text-secondary-light text-sm mt-8'>{preview.text}</div>}
                              <button
                                type='button'
                                className='border-0 bg-transparent p-0 mt-8 text-sm fw-semibold'
                                style={{ color: BRAND }}
                                onClick={() => setOpen((p) => ({ ...p, [c.code]: !p[c.code] }))}
                              >
                                {open[c.code] ? "Sembunyikan detail promo" : "Ada promo? Isi omzet kotor / komisi (opsional)"}
                              </button>
                              {open[c.code] && (
                                <div className='row g-2 mt-4'>
                                  <div className='col-7'>
                                    <InputNumber
                                      {...moneyInputProps}
                                      addonBefore='Kotor'
                                      value={f.gross}
                                      placeholder='Omzet kotor di aplikasi'
                                      inputMode='numeric'
                                      onChange={(v) => setField(c.code, "gross", v)}
                                      disabled={loading}
                                    />
                                  </div>
                                  <div className='col-5'>
                                    <InputNumber
                                      min={0}
                                      max={99}
                                      precision={1}
                                      style={{ width: "100%" }}
                                      addonAfter='%'
                                      value={f.ratePct}
                                      placeholder='Komisi'
                                      inputMode='decimal'
                                      onChange={(v) => setField(c.code, "ratePct", v)}
                                      disabled={loading || isSet(f.gross)}
                                    />
                                  </div>
                                  <div className='col-12 text-secondary-light text-sm'>
                                    Isi <b>salah satu</b>. Omzet kotor: komisi dihitung dari selisih (angka nyata). Komisi %: untuk hari promo, hanya memperbaiki estimasi omzet.
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className='d-flex flex-wrap align-items-center gap-3 mt-20 pt-16 border-top'>
                    <div className='me-auto'>
                      <div className='text-secondary-light text-sm'>Uang diterima · {brandName}</div>
                      <div className='fw-bold' style={{ fontSize: 22 }}>{rupiah(totalNet)}</div>
                      <div className='text-secondary-light text-sm'>
                        {num(totalOrders)} order · omzet kotor ± {rupiah(totalGross)} (estimasi)
                      </div>
                      <div className='mt-4'>
                        Total semua brand hari ini: <b>{rupiah(allBrandsNet)}</b>
                      </div>
                    </div>
                    <Button type='primary' size='large' loading={saving} disabled={pending.length === 0 || invalid} onClick={save}>
                      Simpan{pending.length > 0 ? ` (${pending.length})` : ""}
                    </Button>
                  </div>
                  <div className='text-secondary-light text-sm mt-8'>
                    Isi angka <b>pendapatan bersih</b> dari aplikasi merchant (sudah dipotong komisi dan promo). Isi <b>0</b> untuk kanal tanpa penjualan, supaya hari itu tercatat.
                    Setelah selesai satu brand, ganti ke brand berikutnya di atas. Kolom kosong berarti belum direkap.
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        <div className='col-12 col-xl-5'>
          <div className='card radius-12 border shadow-sm'>
            <div className='card-body p-16 p-md-24'>
              <div className='d-flex align-items-center mb-12'>
                <h6 className='fw-semibold mb-0 me-auto'>{HISTORY_DAYS} Hari Terakhir</h6>
                {missingCount > 0 && <Tag color='warning'>{missingCount} hari belum direkap</Tag>}
              </div>
              <div className='d-flex flex-column'>
                {historyRows.map((h) => (
                  <button
                    key={h.date}
                    type='button'
                    onClick={() => setDate(h.date)}
                    className='d-flex align-items-center gap-2 py-8 border-0 border-bottom bg-transparent text-start w-100'
                    style={{ background: h.date === date ? "#7C000010" : "transparent" }}
                  >
                    <span style={{ width: 92 }}>
                      {dayName(h.date)}, {fmtDate(h.date).slice(0, 5)}
                    </span>
                    {h.recorded ? (
                      <>
                        <b className='ms-auto'>{rupiah(h.netReceived)}</b>
                        <span className='text-secondary-light text-sm' style={{ width: 64, textAlign: "right" }}>
                          {num(h.orderCount)} order
                        </span>
                      </>
                    ) : (
                      <Tag color='warning' className='ms-auto me-0'>Belum direkap</Tag>
                    )}
                  </button>
                ))}
              </div>
              <div className='text-secondary-light text-sm mt-8'>Angka = uang diterima, gabungan semua brand.</div>
            </div>
          </div>
        </div>
      </div>

      <VoidModal
        open={!!voiding}
        title={voiding ? `Batalkan rekap ${brandName} / ${voiding.name}?` : ""}
        description={voiding ? `Rekap ${fmtDate(date)} dengan uang diterima ${rupiah(voiding.netReceived)} tidak akan dihitung di laporan.` : ""}
        onClose={() => setVoiding(null)}
        onConfirm={confirmVoid}
      />
    </ConfigProvider>
  );
};

export default SalesEntryLayer;