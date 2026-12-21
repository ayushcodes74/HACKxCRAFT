import React, { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { buildMapsUrl, formatInr, humanizeLabel, sanitizeTelHref } from "../api/client";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function createPinIcon(bg, symbol, size = 30, ring = false) {
  return L.divIcon({
    className: "an-map-pin-wrapper",
    html: `<div class="an-map-pin${ring ? " is-highlighted" : ""}" style="background:${bg};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.48)}px;"><span>${symbol}</span></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
    tooltipAnchor: [0, -size / 2],
  });
}

const LAYER_META = [
  { key: "hospitals", label: "Hospitals", color: "#043b27", symbol: "H" },
  { key: "labs", label: "Labs", color: "#1d4ed8", symbol: "L" },
  { key: "stores", label: "Medical Shops", color: "#0d9488", symbol: "Rx" },
  { key: "bloodBanks", label: "Blood Banks", color: "#b91c1c", symbol: "B+" },
  { key: "ambulances", label: "Ambulances", color: "#ea580c", symbol: "A" },
];

export default function FacilityMap({
  hospitals = [],
  labs = [],
  stores = [],
  bloodBanks = [],
  ambulances = [],
  coords,
  highlightedHospitalId,
  defaultLayers = {
    hospitals: true,
    labs: true,
    stores: true,
    bloodBanks: true,
    ambulances: true,
  },
  height = 380,
  title = "Interactive Bhopal Healthcare Map",
  subtitle = "Hover any pin for quick details or click for phone & directions. Different markers separate hospitals, labs, Jan Aushadhi medical shops, blood banks, and ambulances.",
  compact = false,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const lastBoundsRef = useRef(null);
  const [activeLayers, setActiveLayers] = useState(defaultLayers);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const centerLat = coords?.enabled && coords.lat !== "" ? Number(coords.lat) : 23.2338;
    const centerLng = coords?.enabled && coords.lng !== "" ? Number(coords.lng) : 77.4195;

    const map = L.map(containerRef.current, {
      center: [
        Number.isFinite(centerLat) ? centerLat : 23.2338,
        Number.isFinite(centerLng) ? centerLng : 77.4195,
      ],
      zoom: 12,
      minZoom: 10,
      maxZoom: 19,
      scrollWheelZoom: true,
      wheelDebounceTime: 40,
      wheelPxPerZoomLevel: 90,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      touchZoom: true,
      doubleClickZoom: true,
      boxZoom: true,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const t = setTimeout(() => map.invalidateSize({ animate: false }), 150);
    const resizeObs =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => map.invalidateSize({ animate: false }))
        : null;
    if (resizeObs && containerRef.current) {
      resizeObs.observe(containerRef.current);
    }
    return () => {
      clearTimeout(t);
      resizeObs?.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  const handleResetView = () => {
    const map = mapRef.current;
    const bounds = lastBoundsRef.current;
    if (!map || !bounds || bounds.length === 0) return;
    if (bounds.length > 1) {
      map.flyToBounds(bounds, { padding: [32, 32], maxZoom: 14, duration: 0.45 });
    } else {
      map.flyTo(bounds[0], 13, { duration: 0.45 });
    }
  };

  const attachZoomOnClick = (map, marker, lat, lng, targetZoom = 16) => {
    marker.on("click", () => {
      const nextZoom = Math.max(map.getZoom(), targetZoom);
      map.flyTo([lat, lng], nextZoom, { duration: 0.5 });
      marker.openPopup();
    });
    return marker;
  };

  const counts = useMemo(
    () => ({
      hospitals: hospitals.length,
      labs: labs.length,
      stores: stores.length,
      bloodBanks: bloodBanks.length,
      ambulances: ambulances.length,
    }),
    [hospitals.length, labs.length, stores.length, bloodBanks.length, ambulances.length]
  );

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const bounds = [];

    // User selected location marker
    if (coords?.enabled && coords.lat !== "" && coords.lng !== "") {
      const uLat = Number(coords.lat);
      const uLng = Number(coords.lng);
      if (Number.isFinite(uLat) && Number.isFinite(uLng)) {
        bounds.push([uLat, uLng]);
        const userMarker = L.marker([uLat, uLng], {
          icon: L.divIcon({
            className: "an-map-pin-wrapper",
            html: `<div class="an-user-dot" title="Your Location"></div>`,
            iconSize: [18, 18],
            iconAnchor: [9, 9],
          }),
          zIndexOffset: 500,
        })
          .bindTooltip("<strong>Your Location</strong>", { direction: "top" })
          .bindPopup("<strong>Your Selected Location</strong>")
          .addTo(layer);
        attachZoomOnClick(map, userMarker, uLat, uLng, 15.5);
      }
    }

    // 1. Hospitals (Deep Forest Green)
    if (activeLayers.hospitals) {
      for (const h of hospitals) {
        const lat = Number(h.latitude);
        const lng = Number(h.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        bounds.push([lat, lng]);
        const isHi = highlightedHospitalId === h.hospital_id;
        const mapsUrl = buildMapsUrl(lat, lng);
        const tel = sanitizeTelHref(h.phone);
        const hoverHtml = `
          <div class="an-tip">
            <div class="an-tip-kind" style="color:#043b27">HOSPITAL · ${escapeHtml(humanizeLabel(h.category))}${h.emergency_available ? " · 24x7 ER" : ""}</div>
            <strong>${escapeHtml(h.name)}</strong>
            ${h.distance_km != null ? `<div>${h.distance_km} km away</div>` : ""}
            ${h.phone ? `<div>${escapeHtml(h.phone)}</div>` : ""}
          </div>
        `;
        const popupHtml = `
          <div class="an-popup">
            <div class="an-tip-kind" style="color:#043b27">HOSPITAL · ${escapeHtml(humanizeLabel(h.category))}</div>
            <strong>${escapeHtml(h.name)}</strong>
            ${h.address ? `<div class="an-popup-addr">${escapeHtml(h.address)}</div>` : ""}
            <div class="an-popup-meta">
              ${h.distance_km != null ? `${h.distance_km} km` : ""}
              ${h.emergency_available ? " · 24x7 ER" : ""}
              ${h.abdm_enabled ? " · ABDM" : ""}
            </div>
            <div class="an-popup-links">
              ${tel ? `<a href="${escapeHtml(tel)}">Call ${escapeHtml(h.phone)}</a>` : ""}
              ${mapsUrl ? `<a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noreferrer">Directions ↗</a>` : ""}
            </div>
          </div>
        `;
        const marker = L.marker([lat, lng], {
          icon: createPinIcon(isHi ? "#b45309" : "#043b27", "🏥", isHi ? 34 : 28, isHi),
          zIndexOffset: isHi ? 400 : 200,
        })
          .bindTooltip(hoverHtml, { direction: "top", sticky: false })
          .bindPopup(popupHtml)
          .addTo(layer);
        attachZoomOnClick(map, marker, lat, lng, 16);
        if (isHi && !compact) marker.openPopup();
      }
    }

    // 2. Diagnostic Labs (Royal Blue)
    if (activeLayers.labs) {
      const seenLabs = new Set();
      for (const l of labs) {
        const lid = l.lab_id || l.lab_name || l.name;
        if (!lid || seenLabs.has(lid)) continue;
        const lat = Number(l.latitude);
        const lng = Number(l.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        seenLabs.add(lid);
        bounds.push([lat, lng]);
        const name = l.lab_name || l.name;
        const addr = l.lab_address || l.address;
        const mapsUrl = buildMapsUrl(lat, lng);
        const tel = sanitizeTelHref(l.phone);
        const hoverHtml = `
          <div class="an-tip">
            <div class="an-tip-kind" style="color:#1d4ed8">DIAGNOSTIC LAB${l.nabl_accredited ? " · NABL" : ""}</div>
            <strong>${escapeHtml(name)}</strong>
            ${l.distance_km != null ? `<div>${l.distance_km} km away</div>` : ""}
            ${l.home_collection ? `<div>Home collection available</div>` : ""}
          </div>
        `;
        const popupHtml = `
          <div class="an-popup">
            <div class="an-tip-kind" style="color:#1d4ed8">DIAGNOSTIC LAB</div>
            <strong>${escapeHtml(name)}</strong>
            ${addr ? `<div class="an-popup-addr">${escapeHtml(addr)}</div>` : ""}
            <div class="an-popup-links">
              ${tel ? `<a href="${escapeHtml(tel)}">Call ${escapeHtml(l.phone)}</a>` : ""}
              ${mapsUrl ? `<a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noreferrer">Directions ↗</a>` : ""}
            </div>
          </div>
        `;
        const labMarker = L.marker([lat, lng], {
          icon: createPinIcon("#1d4ed8", "🧪", 26),
          zIndexOffset: 150,
        })
          .bindTooltip(hoverHtml, { direction: "top" })
          .bindPopup(popupHtml)
          .addTo(layer);
        attachZoomOnClick(map, labMarker, lat, lng, 16);
      }
    }

    // 3. Jan Aushadhi Medical Shops (Teal)
    if (activeLayers.stores) {
      for (const s of stores) {
        const lat = Number(s.latitude);
        const lng = Number(s.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        bounds.push([lat, lng]);
        const mapsUrl = buildMapsUrl(lat, lng);
        const tel = sanitizeTelHref(s.phone);
        const hoverHtml = `
          <div class="an-tip">
            <div class="an-tip-kind" style="color:#0f766e">MEDICAL SHOP · JAN AUSHADHI</div>
            <strong>${escapeHtml(s.kendra_name)}</strong>
            ${s.operating_hours ? `<div>Hours: ${escapeHtml(s.operating_hours)}</div>` : ""}
            ${s.distance_km != null ? `<div>${s.distance_km} km away</div>` : ""}
          </div>
        `;
        const popupHtml = `
          <div class="an-popup">
            <div class="an-tip-kind" style="color:#0f766e">JAN AUSHADHI KENDRA</div>
            <strong>${escapeHtml(s.kendra_name)}</strong>
            ${s.address ? `<div class="an-popup-addr">${escapeHtml(s.address)}</div>` : ""}
            ${s.operating_hours ? `<div class="an-popup-meta">Hours: ${escapeHtml(s.operating_hours)}</div>` : ""}
            <div class="an-popup-links">
              ${tel ? `<a href="${escapeHtml(tel)}">Call ${escapeHtml(s.phone)}</a>` : ""}
              ${mapsUrl ? `<a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noreferrer">Directions ↗</a>` : ""}
            </div>
          </div>
        `;
        const storeMarker = L.marker([lat, lng], {
          icon: createPinIcon("#0d9488", "💊", 26),
          zIndexOffset: 120,
        })
          .bindTooltip(hoverHtml, { direction: "top" })
          .bindPopup(popupHtml)
          .addTo(layer);
        attachZoomOnClick(map, storeMarker, lat, lng, 16);
      }
    }

    // 4. Blood Banks (Crimson Red)
    if (activeLayers.bloodBanks) {
      for (const b of bloodBanks) {
        const lat = Number(b.latitude);
        const lng = Number(b.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        bounds.push([lat, lng]);
        const mapsUrl = buildMapsUrl(lat, lng);
        const tel = sanitizeTelHref(b.phone);
        const stock = b.stock_by_blood_group || {};
        const avail = ["O+", "O-", "A+", "B+"]
          .map((bg) => `${bg}: ${stock[bg] ? humanizeLabel(stock[bg]) : "—"}`)
          .join(" · ");
        const hoverHtml = `
          <div class="an-tip">
            <div class="an-tip-kind" style="color:#b91c1c">BLOOD BANK${b.open_24x7 ? " · 24x7" : ""}</div>
            <strong>${escapeHtml(b.name)}</strong>
            <div>${escapeHtml(avail)}</div>
            ${b.distance_km != null ? `<div>${b.distance_km} km away</div>` : ""}
          </div>
        `;
        const popupHtml = `
          <div class="an-popup">
            <div class="an-tip-kind" style="color:#b91c1c">BLOOD BANK (Snapshot)</div>
            <strong>${escapeHtml(b.name)}</strong>
            ${b.address ? `<div class="an-popup-addr">${escapeHtml(b.address)}</div>` : ""}
            <div class="an-popup-meta">${escapeHtml(avail)}</div>
            <div class="an-popup-links">
              ${tel ? `<a href="${escapeHtml(tel)}">Call ${escapeHtml(b.phone)}</a>` : ""}
              ${mapsUrl ? `<a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noreferrer">Directions ↗</a>` : ""}
            </div>
          </div>
        `;
        const bbMarker = L.marker([lat, lng], {
          icon: createPinIcon("#b91c1c", "🩸", 26),
          zIndexOffset: 160,
        })
          .bindTooltip(hoverHtml, { direction: "top" })
          .bindPopup(popupHtml)
          .addTo(layer);
        attachZoomOnClick(map, bbMarker, lat, lng, 16);
      }
    }

    // 5. Ambulances (Orange)
    if (activeLayers.ambulances) {
      for (const a of ambulances) {
        const lat = Number(a.latitude);
        const lng = Number(a.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        bounds.push([lat, lng]);
        const mapsUrl = buildMapsUrl(lat, lng);
        const tel = a.tel_link || sanitizeTelHref(a.phone);
        const hoverHtml = `
          <div class="an-tip">
            <div class="an-tip-kind" style="color:#c2410c">AMBULANCE · ${escapeHtml(humanizeLabel(a.vehicle_type))}</div>
            <strong>${escapeHtml(a.service_name)}</strong>
            ${a.phone ? `<div>Call: ${escapeHtml(a.phone)}</div>` : ""}
            ${a.est_charge_per_km_inr != null ? `<div>${formatInr(a.est_charge_per_km_inr)}/km est.</div>` : ""}
          </div>
        `;
        const popupHtml = `
          <div class="an-popup">
            <div class="an-tip-kind" style="color:#c2410c">AMBULANCE · ${escapeHtml(humanizeLabel(a.vehicle_type))}</div>
            <strong>${escapeHtml(a.service_name)}</strong>
            ${a.service_area ? `<div class="an-popup-addr">${escapeHtml(a.service_area)}</div>` : ""}
            <div class="an-popup-links">
              ${tel ? `<a href="${escapeHtml(tel)}">Call ${escapeHtml(a.phone || "108")}</a>` : ""}
              ${mapsUrl ? `<a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noreferrer">Location ↗</a>` : ""}
            </div>
          </div>
        `;
        const ambMarker = L.marker([lat, lng], {
          icon: createPinIcon("#ea580c", "🚑", 26),
          zIndexOffset: 180,
        })
          .bindTooltip(hoverHtml, { direction: "top" })
          .bindPopup(popupHtml)
          .addTo(layer);
        attachZoomOnClick(map, ambMarker, lat, lng, 16);
      }
    }

    lastBoundsRef.current = bounds;
    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 14 });
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 13);
    }
  }, [
    hospitals,
    labs,
    stores,
    bloodBanks,
    ambulances,
    activeLayers,
    coords?.enabled,
    coords?.lat,
    coords?.lng,
    highlightedHospitalId,
  ]);

  const toggleLayer = (key) => {
    setActiveLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <section className={compact ? "map-compact-wrap" : "card"} style={compact ? undefined : { marginBottom: 18 }}>
      {!compact && (
        <div className="card-header">
          <div>
            <h2>{title}</h2>
            <p className="muted">{subtitle}</p>
          </div>
          <div className="map-layer-pills" role="group" aria-label="Map layer filters">
            {LAYER_META.map((item) => {
              const count = counts[item.key] || 0;
              if (count === 0) return null;
              const on = Boolean(activeLayers[item.key]);
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`map-layer-pill ${on ? "active" : ""}`}
                  style={on ? { background: item.color, borderColor: item.color, color: "#fff" } : undefined}
                  onClick={() => toggleLayer(item.key)}
                >
                  <span
                    className="map-legend-dot"
                    style={{ background: on ? "#fff" : item.color }}
                  />
                  {item.label} ({count})
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div style={{ position: "relative" }}>
        <div
          ref={containerRef}
          aria-label={title}
          style={{
            width: "100%",
            height,
            borderRadius: 12,
            border: "1px solid var(--border)",
            overflow: "hidden",
            zIndex: 1,
          }}
        />
        <button
          type="button"
          className="map-reset-btn"
          onClick={handleResetView}
          title="Zoom back out to fit all visible pins"
          aria-label="Reset map zoom to show all pins"
        >
          Reset View
        </button>
      </div>
      {!compact && (
        <div className="muted" style={{ fontSize: "0.75rem", marginTop: 8 }}>
          Scroll / pinch with mousepad to zoom · Click any icon to smoothly zoom in &amp; open details.
        </div>
      )}
    </section>
  );
}
