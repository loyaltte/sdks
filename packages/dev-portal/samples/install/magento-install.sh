# region install
composer require loyaltte/magento2-module
bin/magento module:enable Loyaltte_Connector
bin/magento setup:upgrade
bin/magento setup:di:compile   # production mode
bin/magento cache:flush
# endregion
