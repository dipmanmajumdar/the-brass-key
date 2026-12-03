import Image from "next/image";

const IMG = "https://images.unsplash.com/photo-1611892440504-42a792e24d32?auto=format&fit=crop&w=1600&q=80";

export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto grid min-h-[100svh] max-w-6xl items-center gap-10 px-5 pt-24 pb-10 lg:grid-cols-2">
      <div className="relative hidden h-[36rem] overflow-hidden rounded-[2rem] lg:block">
        <Image src={IMG} alt="Heritage room at The Brass Key" fill sizes="50vw" className="object-cover" priority />
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
        <p className="absolute bottom-8 left-8 max-w-sm font-display text-4xl leading-tight text-white">“The key turns, the teak door swings open, and the city goes quiet.”</p>
      </div>
      <div className="mx-auto w-full max-w-md">
        <h1 className="display text-4xl text-ink sm:text-5xl">{title}</h1>
        <p className="mt-2 text-muted-foreground">{subtitle}</p>
        <div className="mt-8">{children}</div>
      </div>
    </div>
  );
}
