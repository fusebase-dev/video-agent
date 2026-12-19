import React from "react";
import {
  AbsoluteFill,
  Composition,
  OffthreadVideo,
  Sequence,
  interpolate,
  registerRoot,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

function Label({ text, accent }) {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 8], [0, 1], {
    extrapolateRight: "clamp",
  });
  return (
    <div
      style={{
        position: "absolute",
        left: "3%",
        top: "4%",
        maxWidth: "70%",
        padding: "12px 18px",
        background: "#15241fed",
        color: "#fff",
        borderLeft: `4px solid ${accent}`,
        borderRadius: 4,
        fontSize: 28,
        fontWeight: 600,
        opacity,
        transform: `translateY(${(1 - opacity) * 8}px)`,
      }}
    >
      {text}
    </div>
  );
}
function Guide({ chapters, accent, title, callouts = [] }) {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  return (
    <AbsoluteFill
      style={{ background: "#fff", fontFamily: "Arial, sans-serif" }}
    >
      <OffthreadVideo
        src={staticFile("source.mp4")}
        style={{ width: "100%", height: "100%", objectFit: "contain" }}
      />
      {chapters.map((chapter) => (
        <Sequence
          key={chapter.chapterId}
          from={Math.round(chapter.start * fps)}
          durationInFrames={Math.max(
            1,
            Math.min(Math.round(chapter.duration * fps), Math.round(3 * fps)),
          )}
        >
          <Label text={chapter.title || title} accent={accent} />
        </Sequence>
      ))}
      {callouts.map((item, index) => (
        <Sequence
          key={index}
          from={Math.round(item.start * fps)}
          durationInFrames={Math.max(1, Math.round(item.duration * fps))}
        >
          <div
            style={{
              position: "absolute",
              left: `${item.x}%`,
              top: `${item.y}%`,
              width: `${item.width}%`,
              height: `${item.height}%`,
              border: `4px solid ${accent}`,
              borderRadius: 8,
              boxSizing: "border-box",
              boxShadow: `0 0 0 3px #ffffff99`,
            }}
          />
        </Sequence>
      ))}
      <div
        style={{
          position: "absolute",
          left: 0,
          bottom: 0,
          height: 3,
          background: accent,
          width: `${(100 * frame) / Math.max(1, durationInFrames - 1)}%`,
        }}
      />
    </AbsoluteFill>
  );
}
registerRoot(() => (
  <Composition
    id="Guide"
    component={Guide}
    width={1920}
    height={1080}
    fps={30}
    durationInFrames={30}
    calculateMetadata={({ props }) => ({
      width: props.width,
      height: props.height,
      fps: props.fps,
      durationInFrames: props.durationInFrames,
    })}
  />
));
