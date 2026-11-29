<?php
/**
 * Plugin Name: Hearsay
 * Description: Hosts Hearsay, a WSPR dashboard anyone can use for their own callsign, at /hearsay/. Hearsay runs in the visitor's browser and gets its data straight from wspr.live and NOAA, so this site only serves a few small static files.
 * Version: 1.0.0
 * Author: W5KV
 * License: MIT
 */

if (!defined('ABSPATH')) exit;

define('HEARSAY_DIR', __DIR__ . '/app/');

register_activation_hook(__FILE__, function () { hearsay_rewrite(); flush_rewrite_rules(); });
register_deactivation_hook(__FILE__, function () { flush_rewrite_rules(); });

function hearsay_rewrite() {
    add_rewrite_rule('^hearsay/?$', 'index.php?hearsay=1&hearsay_file=index.html', 'top');
    add_rewrite_rule('^hearsay/([A-Za-z0-9._-]+)$', 'index.php?hearsay=1&hearsay_file=$matches[1]', 'top');
}
add_action('init', 'hearsay_rewrite');
add_filter('query_vars', function ($v) { $v[] = 'hearsay'; $v[] = 'hearsay_file'; return $v; });

add_action('template_redirect', function () {
    if (!get_query_var('hearsay')) return;
    // the app uses relative links, so it must be opened as /hearsay/ with the slash
    $path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
    if (preg_match('#/hearsay$#', $path)) {
        $q = isset($_SERVER['QUERY_STRING']) && $_SERVER['QUERY_STRING'] !== '' ? '?' . $_SERVER['QUERY_STRING'] : '';
        wp_redirect(home_url('/hearsay/') . $q, 301);
        exit;
    }
    // Many hosts answer .js, .css and image requests themselves without asking WordPress, so the
    // page, manifest and service worker come through here and point at the real files in app/.
    $asset = plugins_url('app/', __FILE__);
    $f = (string) get_query_var('hearsay_file');
    $send = function ($type, $body, $cache) {
        status_header(200);
        header('Content-Type: ' . $type);
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: ' . $cache);
        echo $body;
        exit;
    };
    $read = function ($name) { return (string) file_get_contents(HEARSAY_DIR . $name); };
    $abs = function ($s) use ($asset) {
        return preg_replace('#(["\'])((?:hearsay\.(?:js|css)|icon[\w-]*\.(?:svg|png)|hearsay-standalone\.html)(?:\?v=[\w.]+)?)\1#', '$1' . $asset . '$2$1', $s);
    };
    if ($f === 'index.html') {
        $html = $abs($read('index.html'));
        $html = str_replace('window.HEARSAY_NO_AUTO = true;', 'window.HEARSAY_NO_AUTO = true; window.HEARSAY_SW = "sw";', $html);
        $send('text/html; charset=utf-8', $html, 'no-cache');
    }
    if ($f === 'manifest.webmanifest') $send('application/manifest+json', $abs($read('manifest.webmanifest')), 'no-cache');
    if ($f === 'sw') {
        header('Service-Worker-Allowed: ' . wp_parse_url(home_url('/hearsay/'), PHP_URL_PATH));
        $send('application/javascript; charset=utf-8', $abs($read('sw.js')), 'no-cache');
    }
    status_header(404); nocache_headers(); echo 'Not found'; exit;
}, 0);
