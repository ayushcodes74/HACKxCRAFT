import { useEffect, useRef, useState } from "react";
const photos = [
  "/stats-hospital.jpg",
  "/stats-imaging.jpg",
  "/stats-consultation.jpg",
];
const trails = [
  "/stats-hospital.jpg",
  "/trail-pathology.jpg",
  "/trail-pharmacy.jpg",
  "/stats-imaging.jpg",
  "/trail-reception.jpg",
  "/stats-consultation.jpg",
  "/trail-emergency.jpg",
];
const stats = [
  { key: "hospitals", target: 10, suffix: "", label: "Bhopal hospitals mapped." },
  { key: "labs", target: 40, suffix: "", label: "lab & imaging test prices." },
  { key: "markups", staticValue: "₹0", label: "hidden markups or guesswork." },
];
const clamp = (n) => Math.max(0, Math.min(1, n));
function Headline() {
  const area = useRef(null),
    layer = useRef(null);
  useEffect(() => {
    if (
      matchMedia("(max-width:1023px)").matches ||
      matchMedia("(prefers-reduced-motion:reduce)").matches
    )
      return;
    let pool = [],
      slot = 0,
      photo = 0,
      last = null,
      intro = [],
      shown = false;
    for (let i = 0; i < 10; i++) {
      let el = document.createElement("img");
      el.alt = "";
      layer.current.append(el);
      pool.push(el);
    }
    const next = () => {
      let el = pool[slot];
      slot = (slot + 1) % 10;
      el.getAnimations().forEach((a) => a.cancel());
      el.src = trails[photo++ % trails.length];
      return el;
    };
    const place = (el, x, y, angle) => {
      el.style.transform = `translate(${x}px,${y}px) rotate(${angle}deg)`;
    };
    const fadeIntro = () => {
      if (!shown) return;
      shown = false;
      intro.forEach((el) =>
        el.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 250,
          easing: "cubic-bezier(.215,.61,.355,1)",
          fill: "forwards",
        }),
      );
      intro = [];
    };
    const move = (e) => {
      fadeIntro();
      let rect = area.current.getBoundingClientRect(),
        x = e.clientX - rect.left,
        y = e.clientY - rect.top;
      if (last && Math.hypot(x - last.x, y - last.y) < 100) return;
      last = { x, y };
      let el = next(),
        angle = (Math.random() - 0.5) * 20,
        dx = (Math.random() - 0.5) * 24,
        dy = (Math.random() - 0.5) * 24;
      place(el, x - 90, y - 90, angle);
      el.style.opacity = 1;
      el.animate(
        [
          {
            opacity: 1,
            transform: `translate(${x - 90}px,${y - 90}px) rotate(${angle}deg) scale(1)`,
          },
          {
            opacity: 0,
            transform: `translate(${x - 90 + dx}px,${y - 90 + dy}px) rotate(${angle}deg) scale(.4)`,
          },
        ],
        {
          duration: 1500,
          delay: 600,
          easing: "cubic-bezier(.215,.61,.355,1)",
          fill: "forwards",
        },
      );
    };
    let observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          shown = true;
          intro = [];
          let { width, height } = area.current.getBoundingClientRect();
          for (let i = 0; i < 10; i++) {
            let el = next();
            place(
              el,
              width * (0.15 + (0.7 * i) / 9) - 90,
              height * (0.6 - (0.4 * i) / 9) - 90,
              (Math.random() - 0.5) * 10,
            );
            el.animate(
              [
                { opacity: 0, scale: 0.95 },
                { opacity: 1, scale: 1 },
              ],
              {
                duration: 350,
                delay: i * 80,
                easing: "cubic-bezier(.215,.61,.355,1)",
                fill: "both",
              },
            );
            intro.push(el);
          }
        } else {
          shown = false;
          last = null;
          pool.forEach((el) =>
            el.animate([{ opacity: 0 }], { duration: 300, fill: "forwards" }),
          );
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(area.current);
    let node = area.current;
    node.addEventListener("pointermove", move);
    const leave = () => {
      last = null;
    };
    node.addEventListener("pointerleave", leave);
    return () => {
      observer.disconnect();
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerleave", leave);
      pool.forEach((e) => e.remove());
    };
  }, []);
  return (
    <section ref={area} className="headline">
      <div ref={layer} className="trail" aria-hidden="true" />
      <div className="words">
        <h2>
          <span>Healthcare</span>
          <span>shouldn't mean</span>
          <span>guessing bills.</span>
        </h2>
        <p className="desktop-intro">
          <b>
            Arogya gives you clear cost ranges, scheme rules, and diagnostic
            savings before you visit.
          </b>
          <br />
          Built for patients and families comparing govt, trust, private, and
          corporate care—with zero fabricated prices.
        </p>
        <p className="mobile-intro">
          <b>
            Navigate hospitals, insurance rules, diagnostic labs, and Jan
            Aushadhi generics in one place.
          </b>{" "}
          Clear ranges, multilingual symptom routing, and explicit disclaimers
          every step of the way.
        </p>
      </div>
      <div className="mobile-cards" aria-hidden="true">
        {[trails[0], trails[1], trails[2], trails[3], trails[4]].map(
          (src, i) => (
            <img
              key={src}
              src={src}
              alt=""
              style={{
                left: `calc(50% + ${(i - 2) * 90 - 75}px)`,
                top: 288 - i * 30,
                transform: `rotate(${i % 2 ? 2 : -2}deg)`,
                zIndex: 5 - Math.abs(i - 2),
              }}
            />
          ),
        )}
      </div>
    </section>
  );
}
export default function App() {
  let root = useRef(null),
    photo = useRef(null),
    labels = useRef(null);
  const [counts, setCounts] = useState({ hospitals: 0, labs: 0 });
  const hasAnimated = useRef(false);

  useEffect(() => {
    const el = labels.current;
    if (!el) return;
    if (matchMedia("(prefers-reduced-motion:reduce)").matches) {
      setCounts({ hospitals: 10, labs: 40 });
      return;
    }
    let rafId;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting || hasAnimated.current) return;
        hasAnimated.current = true;
        const duration = 1200;
        const start = performance.now();
        const step = (now) => {
          const t = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - t, 3);
          setCounts({
            hospitals: Math.round(10 * eased),
            labs: Math.round(40 * eased),
          });
          if (t < 1) {
            rafId = requestAnimationFrame(step);
          }
        };
        rafId = requestAnimationFrame(step);
        observer.disconnect();
      },
      { threshold: 0.25 }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);
  useEffect(() => {
    let frame,
      progress = 0,
      prior = performance.now();
    function update(now) {
      let height = innerHeight;
      let target = clamp(-root.current.getBoundingClientRect().top / height);
      let dt = Math.min(64, now - prior);
      prior = now;
      progress += (target - progress) * (1 - Math.exp(-dt / 180));
      let time = progress * 0.8;
      let p = clamp(time / 0.5),
        ease = 1 - (1 - p) ** 2;
      let width = innerWidth * (1 - 0.7 * ease),
        h = height + (innerWidth * 0.3 - height) * ease;
      photo.current.style.width = width + "px";
      photo.current.style.height = h + "px";
      photo.current.style.opacity = 1 - clamp((time - 0.5) / 0.3);
      [...labels.current.children].forEach((el, i) => {
        let v = clamp((time - 0.1 - i * 0.03) / 0.18);
        v = 1 - (1 - v) ** 2;
        el.style.opacity = 1 - v;
        el.style.transform = `translateY(${-200 * v}px)`;
        el.style.filter = `blur(${10 * v}px)`;
      });
      frame = requestAnimationFrame(update);
    }
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <main ref={root} id="reconstruction">
      <div className="stats-stage">
        <div className="pinned">
          <div ref={photo} className="photo-panel">
            {photos.map((src) => (
              <div
                key={src}
                className="photo"
                style={{ backgroundImage: `url(${src})` }}
              />
            ))}
          </div>
          <div ref={labels} className="stat-labels">
            {stats.map((item) => (
              <div key={item.key}>
                <strong>
                  {item.staticValue ?? `${counts[item.key] ?? 0}${item.suffix || ""}`}
                </strong>
                <span>{item.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <Headline />
    </main>
  );
}
