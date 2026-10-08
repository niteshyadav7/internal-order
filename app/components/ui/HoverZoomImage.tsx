'use client';

import React, { useState } from 'react';
import { ZoomIn } from 'lucide-react';

interface HoverZoomImageProps {
  src: string;
  alt?: string;
  className?: string;
  imageClassName?: string;
  onClick?: () => void;
  hoverScale?: number;
  showBadge?: boolean;
  badgeText?: string;
}

export default function HoverZoomImage({
  src,
  alt = 'Product image',
  className = '',
  imageClassName = '',
  onClick,
  hoverScale = 2.2,
  showBadge = true,
  badgeText = 'Zoom HD'
}: HoverZoomImageProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [transformOrigin, setTransformOrigin] = useState('center center');

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - left) / width) * 100;
    const y = ((e.clientY - top) / height) * 100;
    setTransformOrigin(`${x}% ${y}%`);
    setIsHovered(true);
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    setTransformOrigin('center center');
  };

  return (
    <div
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`relative overflow-hidden cursor-zoom-in group select-none ${className}`}
    >
      <img
        src={src}
        alt={alt}
        className={`w-full h-full object-cover transition-transform duration-150 ease-out ${imageClassName}`}
        style={{
          transform: isHovered ? `scale(${hoverScale})` : 'scale(1)',
          transformOrigin: transformOrigin
        }}
        loading="lazy"
        decoding="async"
      />

      {/* Floating HD Zoom Badge on Hover */}
      {showBadge && (
        <div className="absolute bottom-2.5 right-2.5 z-10 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-200">
          <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-black/75 backdrop-blur-md text-white text-[10px] font-black tracking-wide border border-white/15 shadow-lg">
            <ZoomIn className="w-3 h-3 text-amber-300" />
            <span>{badgeText}</span>
          </span>
        </div>
      )}
    </div>
  );
}
