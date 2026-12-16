"use client";

export type TutorialVideo = {
  id: string;
  title: string;
  description: string;
  src: string;
  duration?: string;
};

type TutorialVideoLibraryProps = {
  title?: string;
  description?: string;
  videos: TutorialVideo[];
};

/**
 * Vídeos curtos de orientação contextual. Os arquivos são locais para manter
 * o treinamento disponível mesmo quando a academia estiver sem conexão.
 */
export function TutorialVideoLibrary({
  title = "Vídeos explicativos",
  description = "Assista ao fluxo antes de começar. Os controles funcionam no celular e no computador.",
  videos,
}: TutorialVideoLibraryProps) {
  if (!videos.length) return null;

  return (
    <section className="tutorial-video-library" aria-label={title}>
      <header className="tutorial-video-library-header">
        <div>
          <span>GUIA RÁPIDO</span>
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
        <small>{videos.length} {videos.length === 1 ? "vídeo" : "vídeos"}</small>
      </header>
      <div className="tutorial-video-list">
        {videos.map((video) => (
          <article className="tutorial-video-card" key={video.id}>
            <div className="tutorial-video-copy">
              <span>PASSO A PASSO</span>
              <h4>{video.title}</h4>
              <p>{video.description}</p>
              {video.duration && <small>{video.duration} · demonstração sem dados reais</small>}
            </div>
            <video
              controls
              playsInline
              preload="metadata"
              src={video.src}
              aria-label={`Vídeo explicativo: ${video.title}`}
            >
              Seu navegador não oferece suporte a vídeo.
            </video>
          </article>
        ))}
      </div>
    </section>
  );
}
