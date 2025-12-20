import React, { useMemo } from 'react';

interface WeatherBackgroundProps {
    weatherCode: number;
    isDay: boolean;
    className?: string;
}

export function WeatherBackground({ weatherCode, isDay, className }: WeatherBackgroundProps) {
    // Determine weather type
    const type = useMemo(() => {
        if (weatherCode === 0) return 'clear';
        if ([1, 2, 3].includes(weatherCode)) return 'cloudy';
        if ([45, 48].includes(weatherCode)) return 'fog';
        if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(weatherCode)) return 'rain';
        if ([71, 73, 75, 77, 85, 86].includes(weatherCode)) return 'snow';
        if ([95, 96, 99].includes(weatherCode)) return 'storm';
        return 'clear';
    }, [weatherCode]);

    // Background gradients
    const getBackground = () => {
        if (!isDay) return 'bg-gradient-to-b from-slate-900 via-slate-800 to-slate-900'; // Night
        switch (type) {
            case 'clear': return 'bg-gradient-to-b from-sky-400 via-sky-300 to-blue-200';
            case 'cloudy': return 'bg-gradient-to-b from-slate-300 via-slate-200 to-gray-200';
            case 'rain': return 'bg-gradient-to-b from-slate-700 via-slate-600 to-slate-500';
            case 'storm': return 'bg-gradient-to-b from-slate-800 via-slate-900 to-slate-800';
            case 'snow': return 'bg-gradient-to-b from-slate-200 via-white to-slate-200';
            case 'fog': return 'bg-gradient-to-b from-slate-400 via-slate-300 to-slate-400';
            default: return 'bg-gradient-to-b from-sky-400 via-sky-300 to-blue-200';
        }
    };

    return (
        <div className={`overflow-hidden transition-colors duration-1000 ${getBackground()} ${className || 'fixed inset-0 -z-10'}`}>
            {/* Stars (Night only) */}
            {!isDay && (
                <div className="absolute inset-0">
                    {[...Array(20)].map((_, i) => (
                        <div
                            key={`star-${i}`}
                            className="absolute w-1 h-1 bg-white rounded-full animate-twinkle"
                            style={{
                                left: `${Math.random() * 100}%`,
                                top: `${Math.random() * 60}%`,
                                animationDelay: `${Math.random() * 3}s`,
                                opacity: Math.random()
                            }}
                        />
                    ))}
                </div>
            )}

            {/* Celestial Bodies */}
            <div className={`absolute transition-all duration-1000 ease-in-out ${isDay ? 'top-[10%] right-[10%] opacity-100' : 'top-[120%] right-[10%] opacity-0'}`}>
                {/* Sun Glow */}
                <div className="w-24 h-24 rounded-full bg-yellow-300 blur-xl opacity-60 absolute animate-pulse-glow" />
                {/* Sun Rays */}
                <div className="absolute inset-0 w-16 h-16 flex items-center justify-center animate-rotate-slow">
                    {[...Array(8)].map((_, i) => (
                        <div key={i} className="absolute w-24 h-2 bg-yellow-400/30 rounded-full" style={{ transform: `rotate(${i * 45}deg)` }} />
                    ))}
                </div>
                {/* Sun Core */}
                <div className="w-16 h-16 rounded-full bg-yellow-400 shadow-[0_0_40px_rgba(250,204,21,0.6)] relative z-10" />
            </div>

            <div className={`absolute transition-all duration-1000 ease-in-out ${!isDay ? 'top-[10%] right-[10%] opacity-100' : '-top-[20%] right-[10%] opacity-0'}`}>
                {/* Moon Glow */}
                <div className="w-20 h-20 rounded-full bg-white/10 blur-xl opacity-50 absolute animate-pulse-glow" />
                <div className="w-16 h-16 rounded-full bg-slate-100 shadow-[0_0_20px_rgba(255,255,255,0.4)] relative z-10" />
                <div className="absolute top-3 left-4 w-3 h-3 rounded-full bg-slate-200 opacity-50 z-20" />
                <div className="absolute top-8 left-8 w-5 h-5 rounded-full bg-slate-200 opacity-50 z-20" />
            </div>

            {/* Clouds */}
            {(type === 'cloudy' || type === 'rain' || type === 'storm' || type === 'snow') && (
                <>
                    <div className="absolute top-[20%] w-[30%] h-[15%] bg-white/40 rounded-full blur-xl animate-drift-slow" style={{ animationDelay: '0s' }} />
                    <div className="absolute top-[40%] w-[40%] h-[20%] bg-white/30 rounded-full blur-xl animate-drift-medium" style={{ animationDelay: '-5s' }} />
                    <div className="absolute top-[10%] w-[35%] h-[18%] bg-white/20 rounded-full blur-xl animate-drift-fast" style={{ animationDelay: '-10s' }} />
                </>
            )}

            {/* Rain */}
            {(type === 'rain' || type === 'storm') && (
                <div className="absolute inset-0 pointer-events-none">
                    {[...Array(150)].map((_, i) => (
                        <div
                            key={i}
                            className="absolute w-0.5 h-4 bg-blue-200/50 rounded-full animate-rain"
                            style={{
                                left: `${Math.random() * 100}%`,
                                top: `-${Math.random() * 20}%`,
                                animationDuration: `${0.5 + Math.random() * 0.5}s`,
                                animationDelay: `${Math.random() * 2}s`
                            }}
                        />
                    ))}
                </div>
            )}

            {/* Snow */}
            {type === 'snow' && (
                <div className="absolute inset-0 pointer-events-none">
                    {[...Array(80)].map((_, i) => (
                        <div
                            key={i}
                            className="absolute w-1.5 h-1.5 bg-white/80 rounded-full animate-snow"
                            style={{
                                left: `${Math.random() * 100}%`,
                                top: `-${Math.random() * 20}%`,
                                animationDuration: `${3 + Math.random() * 5}s`,
                                animationDelay: `${Math.random() * 5}s`
                            }}
                        />
                    ))}
                </div>
            )}

            {/* Storm Flashes */}
            {type === 'storm' && (
                <div className="absolute inset-0 bg-white/30 animate-lightning pointer-events-none" />
            )}

            {/* Fog */}
            {type === 'fog' && (
                <div className="absolute inset-0 bg-white/30 animate-pulse pointer-events-none" />
            )}
        </div>
    );
}
