import React from "react";

export const ClassicLogo: React.FC<{ className?: string }> = ({
  className = "w-36 sm:w-44",
}) => {
  return (
    <div className={`select-none ${className}`}>
      <svg
        viewBox="0 0 240 110"
        className="w-full h-auto overflow-visible drop-shadow-[0_4px_6px_rgba(0,0,0,0.75)]"
      >
        <defs>
          <path
            id="pikachuArc"
            d="M 18 82 Q 115 18 222 48"
            fill="none"
          />
          <linearGradient id="pikaYellow" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#fff04d" />
            <stop offset="55%" stopColor="#ffd000" />
            <stop offset="100%" stopColor="#f59e0b" />
          </linearGradient>
        </defs>

        {/* Outer white sticker stroke */}
        <text
          fontFamily="'Nunito', sans-serif"
          fontWeight="900"
          fontSize="44"
          letterSpacing="1"
          stroke="#ffffff"
          strokeWidth="13"
          strokeLinejoin="round"
          fill="none"
        >
          <textPath href="#pikachuArc" startOffset="4%">
            Pikachu
          </textPath>
        </text>

        {/* Classic thick blue 3D outline */}
        <text
          fontFamily="'Nunito', sans-serif"
          fontWeight="900"
          fontSize="44"
          letterSpacing="1"
          stroke="#0369a1"
          strokeWidth="8.5"
          strokeLinejoin="round"
          fill="none"
        >
          <textPath href="#pikachuArc" startOffset="4%">
            Pikachu
          </textPath>
        </text>

        {/* Inner yellow fill */}
        <text
          fontFamily="'Nunito', sans-serif"
          fontWeight="900"
          fontSize="44"
          letterSpacing="1"
          fill="url(#pikaYellow)"
        >
          <textPath href="#pikachuArc" startOffset="4%">
            Pikachu
          </textPath>
        </text>

        {/* "Game" subtitle */}
        <text
          x="132"
          y="92"
          fontFamily="'Nunito', sans-serif"
          fontWeight="800"
          fontSize="23"
          fill="#fcd34d"
          stroke="#2b1102"
          strokeWidth="3.5"
          paintOrder="stroke"
        >
          Game
        </text>
      </svg>
    </div>
  );
};
