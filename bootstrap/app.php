<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->statefulApi();

        // The SPA stores the chosen interface language in a plain (unencrypted)
        // cookie so the server can answer in the same language.
        $middleware->encryptCookies(except: ['piao_lang']);
        $middleware->web(append: [\App\Http\Middleware\LocalizeApi::class]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        // A record that is gone (already archived, removed by someone else) answers in plain words,
        // never with the internal model name.
        $exceptions->render(function (\Illuminate\Database\Eloquent\ModelNotFoundException $e, \Illuminate\Http\Request $request) {
            if ($request->expectsJson() || $request->ajax()) {
                return response()->json([
                    'message' => 'This record was not found. It may have already been archived or changed by someone else. Please refresh the page.',
                ], 404);
            }
        });
        // A database error nobody caught: say what is wrong in plain words (and never show SQL).
        $exceptions->render(function (\Illuminate\Database\QueryException $e, \Illuminate\Http\Request $request) {
            if (! ($request->expectsJson() || $request->ajax())) {
                return null;
            }
            $known = \App\Support\FriendlyError::from($e);
            \Illuminate\Support\Facades\Log::error($e->getMessage(), ['exception' => $e, 'url' => $request->fullUrl()]);
            if ($known) {
                return response()->json(['message' => $known[0]], $known[1]);
            }

            return null;
        });
    })->create();