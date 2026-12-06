<?php
/**
 * Unit test bootstrap that works without Magento: in a Magento install, in loyaltte/sdks CI and in the split repo.
 *
 * Tools: run `composer install` in Test/ci (phpunit and the coding standard only, no Magento credentials).
 * The module is loaded by PSR-4 from the module folder. The Loyaltte PHP SDK is loaded from the first of:
 * LOYALTTE_SDK_PHP_SRC, ../sdk-php/src (monorepo and loyaltte/sdks), or a Composer autoloader (vendor).
 */
declare(strict_types=1);

$module = dirname(__DIR__);

foreach ([__DIR__ . '/ci/vendor/autoload.php', $module . '/vendor/autoload.php'] as $autoload) {
    if (is_file($autoload)) {
        require_once $autoload;
        break;
    }
}

$sdk = getenv('LOYALTTE_SDK_PHP_SRC') ?: $module . '/../sdk-php/src';
$roots = [
    'Loyaltte\\Connector\\Test\\' => $module . '/Test/',
    'Loyaltte\\Connector\\' => $module . '/',
    'Loyaltte\\' => rtrim($sdk, '/') . '/',
];

spl_autoload_register(static function (string $class) use ($roots): void {
    foreach ($roots as $prefix => $dir) {
        if (strpos($class, $prefix) !== 0) {
            continue;
        }
        $file = $dir . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
        if (is_file($file)) {
            require_once $file;
            return;
        }
    }
});
