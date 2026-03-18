'use client';

import { useEffect, useRef } from 'react';
import { useDiagramInteractivity } from '../../diagram/hooks';

interface ImageNodeProps {
  data: {
    messages?: string[];
    svg?: string;
    lang?: string;
  };
}

export const ImageNode = ({ data }: ImageNodeProps) => {
  const { messages = [], svg, lang = '' } = data;
  const svgContainerRef = useRef<HTMLDivElement>(null);

  // Set innerHTML manually so ReactFlow re-renders don't replace the SVG DOM
  useEffect(() => {
    if (svgContainerRef.current && svg) {
      svgContainerRef.current.innerHTML = svg;
    }
  }, [svg]);

  useDiagramInteractivity(svgContainerRef, { lang, svg: svg ?? '' });

  return (
    <div className="bg-white shadow-lg p-4 rounded-lg" style={{ pointerEvents: 'auto' }}>
      {svg ? (
        <div className="relative">
          <div
            ref={svgContainerRef}
            style={{ width: '100%', height: '100%', background: 'transparent', border: 'none' }}
          />
        </div>
      ) : (
        <div className="flex justify-center items-center w-[800px] h-[600px] text-muted-foreground">
          {messages.length > 0 ? (
            <div className="flex flex-col gap-2">
              {messages.map((message, id) => (
                <div key={`${id.toString()}-message`}>{message}</div>
              ))}
            </div>
          ) : (
            <div>Preview will be available once the diagram is rendered</div>
          )}
        </div>
      )}
    </div>
  );
};
