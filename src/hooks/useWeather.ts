import { useState, useEffect } from 'react';

export interface WeatherData {
    temperature: number;
    weatherCode: number;
    isDay: boolean;
    loading: boolean;
    error: string | null;
}

// WMO Weather interpretation codes (WW)
// 0: Clear sky
// 1, 2, 3: Mainly clear, partly cloudy, and overcast
// 45, 48: Fog and depositing rime fog
// 51, 53, 55: Drizzle: Light, moderate, and dense intensity
// 56, 57: Freezing Drizzle: Light and dense intensity
// 61, 63, 65: Rain: Slight, moderate and heavy intensity
// 66, 67: Freezing Rain: Light and heavy intensity
// 71, 73, 75: Snow fall: Slight, moderate, and heavy intensity
// 77: Snow grains
// 80, 81, 82: Rain showers: Slight, moderate, and violent
// 85, 86: Snow showers slight and heavy
// 95: Thunderstorm: Slight or moderate
// 96, 99: Thunderstorm with slight and heavy hail

export function useWeather() {
    const [weather, setWeather] = useState<WeatherData>({
        temperature: 0,
        weatherCode: 0,
        isDay: true,
        loading: true,
        error: null,
    });

    const fetchWeather = async (lat: number, lon: number) => {
        try {
            const res = await fetch(
                `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,is_day,weather_code&timezone=auto`
            );
            if (!res.ok) throw new Error('Failed to fetch weather data');
            const data = await res.json();
            setWeather({
                temperature: data.current.temperature_2m,
                isDay: !!data.current.is_day,
                weatherCode: data.current.weather_code,
                loading: false,
                error: null,
            });
        } catch (err: any) {
            setWeather(prev => ({ ...prev, loading: false, error: err.message }));
        }
    };

    useEffect(() => {
        if (!navigator.geolocation) {
            setWeather(prev => ({ ...prev, loading: false, error: "Geolocation not supported" }));
            return;
        }

        navigator.geolocation.getCurrentPosition(
            (position) => {
                fetchWeather(position.coords.latitude, position.coords.longitude);
            },
            (err) => {
                // Default to London if denied
                console.warn("Geolocation denied, defaulting to London");
                fetchWeather(51.5074, -0.1278);
            }
        );

        // Poll every 15 minutes
        const interval = setInterval(() => {
            navigator.geolocation.getCurrentPosition(
                (position) => fetchWeather(position.coords.latitude, position.coords.longitude),
                () => fetchWeather(51.5074, -0.1278)
            );
        }, 15 * 60 * 1000);

        return () => clearInterval(interval);
    }, []);

    return weather;
}
