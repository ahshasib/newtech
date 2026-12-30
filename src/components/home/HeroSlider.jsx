import { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';

const AUTO_INTERVAL_MS = 4800;
const DRAG_THRESHOLD_PX = 42;

export default function HeroSlider({ slides = [] }) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const lockAxisRef = useRef(null); // 'x' | 'y' | null
  const movedRef = useRef(false);
  const resumeTimerRef = useRef(null);
  const count = slides.length;

  const goTo = useCallback(
    (index) => {
      if (count === 0) return;
      const next = ((index % count) + count) % count;
      setActiveIdx(next);
    },
    [count]
  );

  useEffect(() => {
    if (activeIdx >= count && count > 0) {
      setActiveIdx(0);
    }
  }, [activeIdx, count]);

  // Automatic cycling every 4.8s, paused on hover or while dragging
  useEffect(() => {
    if (count <= 1 || isPaused || isDragging) return;
    const id = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % count);
    }, AUTO_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [count, isPaused, isDragging]);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current) window.clearTimeout(resumeTimerRef.current);
    };
  }, []);

  const scheduleResume = () => {
    if (resumeTimerRef.current) window.clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = window.setTimeout(() => {
      setIsPaused(false);
    }, 1800);
  };

  const applyElasticOffset = (delta) => {
    const atStart = activeIdx === 0 && delta > 0;
    const atEnd = activeIdx === count - 1 && delta < 0;
    return atStart || atEnd ? delta * 0.35 : delta;
  };

  const handlePointerStart = (clientX, clientY) => {
    startXRef.current = clientX;
    startYRef.current = clientY;
    lockAxisRef.current = null;
    movedRef.current = false;
    setIsDragging(true);
    setDragOffset(0);
    setIsPaused(true);
  };

  const handlePointerMove = (clientX, clientY) => {
    if (!isDragging) return;
    const dx = clientX - startXRef.current;
    const dy = clientY - startYRef.current;

    if (!lockAxisRef.current) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      lockAxisRef.current = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }

    if (lockAxisRef.current === 'y') {
      // Allow vertical page scroll smoothly without fighting the slider
      return;
    }

    if (Math.abs(dx) > 8) movedRef.current = true;
    setDragOffset(applyElasticOffset(dx));
  };

  const handlePointerEnd = (clientX, resumeAfter = true) => {
    if (!isDragging) return;
    const dx = lockAxisRef.current === 'x' ? clientX - startXRef.current : 0;
    setIsDragging(false);
    setDragOffset(0);
    lockAxisRef.current = null;

    if (dx <= -DRAG_THRESHOLD_PX) {
      goTo(activeIdx + 1);
    } else if (dx >= DRAG_THRESHOLD_PX) {
      goTo(activeIdx - 1);
    }
    if (resumeAfter) scheduleResume();
  };

  if (count === 0) return null;

  return (
    <section
      className="max-w-[1380px] mx-auto px-3 sm:px-4 pt-4 sm:pt-5"
      aria-label="Featured promotions"
    >
      <div
        className="relative rounded-2xl overflow-hidden border border-slate-200/80 bg-slate-900 select-none cursor-grab active:cursor-grabbing touch-pan-y shadow-xs"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={(e) => {
          if (isDragging) handlePointerEnd(e.clientX, true);
          setIsPaused(false);
        }}
        onMouseDown={(e) => {
          if (e.button !== 0 || e.target.closest('a, button')) return;
          handlePointerStart(e.clientX, e.clientY);
        }}
        onMouseMove={(e) => handlePointerMove(e.clientX, e.clientY)}
        onMouseUp={(e) => handlePointerEnd(e.clientX, false)}
        onTouchStart={(e) => {
          if (e.target.closest('a, button')) return;
          const t = e.touches[0];
          handlePointerStart(t.clientX, t.clientY);
        }}
        onTouchMove={(e) => {
          const t = e.touches[0];
          handlePointerMove(t.clientX, t.clientY);
        }}
        onTouchEnd={(e) => {
          const endX = e.changedTouches[0]?.clientX ?? startXRef.current;
          handlePointerEnd(endX, true);
        }}
      >
        {/* Silky GPU Sliding Track */}
        <div
          className="flex will-change-transform"
          style={{
            transform: `translate3d(calc(${-activeIdx * 100}% + ${dragOffset}px), 0, 0)`,
            transition: isDragging
              ? 'none'
              : 'transform 720ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {slides.map((slide, idx) => {
            const isActive = idx === activeIdx;
            const hasOverlayContent = Boolean(slide.subtitle || slide.description || slide.ctaLabel);
            const isLightTheme = slide.theme === 'light';
            return (
              <div
                key={slide.id}
                className={`relative w-full shrink-0 h-[300px] sm:h-[380px] lg:h-[450px] flex items-center justify-center overflow-hidden ${
                  slide.backdrop || 'bg-slate-900'
                }`}
                aria-hidden={!isActive}
              >
                <Link
                  to={slide.ctaLink || '/shop'}
                  draggable={false}
                  tabIndex={isActive ? 0 : -1}
                  aria-label={slide.title}
                  onClick={(e) => {
                    if (movedRef.current) e.preventDefault();
                  }}
                  className="block w-full h-full relative"
                >
                  <img
                    src={slide.image}
                    alt={slide.title}
                    draggable={false}
                    loading={idx === 0 ? 'eager' : 'lazy'}
                    className="w-full h-full object-cover object-center pointer-events-none select-none transition-transform duration-[1100ms] ease-out"
                    style={{
                      transform: isActive ? 'scale(1)' : 'scale(1.03)',
                    }}
                  />
                  {hasOverlayContent && (
                    <div
                      className={`absolute inset-0 flex items-center p-6 sm:p-10 lg:p-14 ${
                        isLightTheme
                          ? 'bg-gradient-to-r from-white/90 via-white/60 to-transparent text-slate-900'
                          : 'bg-gradient-to-r from-slate-950/85 via-slate-950/45 to-transparent text-white'
                      }`}
                    >
                      <div className="max-w-lg space-y-2.5 sm:space-y-3">
                        {slide.subtitle && (
                          <p
                            className={`text-xs sm:text-sm font-semibold tracking-wide uppercase ${
                              isLightTheme ? 'text-[#0b63ce]' : 'text-sky-300'
                            }`}
                          >
                            {slide.subtitle}
                          </p>
                        )}
                        {slide.title && (
                          <h2 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold leading-tight">
                            {slide.title}
                          </h2>
                        )}
                        {slide.description && (
                          <p
                            className={`text-xs sm:text-sm leading-relaxed line-clamp-3 ${
                              isLightTheme ? 'text-slate-700' : 'text-slate-200'
                            }`}
                          >
                            {slide.description}
                          </p>
                        )}
                        {slide.ctaLabel && (
                          <span className="inline-flex items-center mt-1 px-4 py-2 rounded-lg bg-[#0b63ce] text-white text-xs sm:text-sm font-semibold shadow-sm">
                            {slide.ctaLabel}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </Link>
              </div>
            );
          })}
        </div>

        {/* Subtle bottom pagination indicators */}
        <div
          className="absolute bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-slate-950/35 backdrop-blur-xs"
          role="tablist"
          aria-label="Hero slide pagination"
        >
          {slides.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={idx === activeIdx}
              aria-label={`Show slide ${idx + 1}: ${s.title}`}
              onClick={() => goTo(idx)}
              className="p-1.5 flex items-center justify-center"
            >
              <span
                className={`block h-1.5 rounded-full transition-all duration-300 ${
                  idx === activeIdx ? 'w-7 bg-white' : 'w-1.5 bg-white/55 hover:bg-white/85'
                }`}
              />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
