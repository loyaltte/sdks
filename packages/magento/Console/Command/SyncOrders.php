<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Console\Command;

use Loyaltte\Connector\Model\OrderEnqueuer;
use Magento\Framework\App\State;
use Magento\Sales\Model\Order;
use Magento\Sales\Model\ResourceModel\Order\CollectionFactory;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Helper\ProgressBar;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;

/**
 * bin/magento loyaltte:sync-orders [--since=YYYY-MM-DD] [--dry-run] [--limit=N]
 *
 * Queues bills (and returns) for past orders. Idempotency keys are unique, so running it again never
 * duplicates anything. The cron sends them.
 */
class SyncOrders extends Command
{
    private const BATCH = 200;

    /** @var CollectionFactory */
    private $collectionFactory;

    /** @var OrderEnqueuer */
    private $enqueuer;

    /** @var State */
    private $state;

    /**
     * @param CollectionFactory $collectionFactory
     * @param OrderEnqueuer $enqueuer
     * @param State $state
     * @param string|null $name
     */
    public function __construct(
        CollectionFactory $collectionFactory,
        OrderEnqueuer $enqueuer,
        State $state,
        ?string $name = null
    ) {
        parent::__construct($name);
        $this->collectionFactory = $collectionFactory;
        $this->enqueuer = $enqueuer;
        $this->state = $state;
    }

    /**
     * @inheritdoc
     */
    protected function configure(): void
    {
        $this->setName('loyaltte:sync-orders')
            ->setDescription('Queue Loyaltte bills (and returns) for past orders that reached the chosen state')
            ->addOption('since', null, InputOption::VALUE_REQUIRED, 'Only orders updated on or after YYYY-MM-DD')
            ->addOption('dry-run', null, InputOption::VALUE_NONE, 'Count what would be queued, change nothing')
            ->addOption('limit', null, InputOption::VALUE_REQUIRED, 'Look at at most N orders');
    }

    /**
     * @inheritdoc
     */
    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        try {
            $this->state->setAreaCode('adminhtml');
        } catch (\Throwable $e) {
            unset($e); // area code already set
        }
        $since = $input->getOption('since');
        if ($since !== null && (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$since) !== 1 || strtotime((string)$since) === false)) {
            $output->writeln('<error>--since must look like 2026-11-01</error>');
            return Command::FAILURE;
        }
        $limit = $input->getOption('limit') !== null ? max(1, (int)$input->getOption('limit')) : null;
        $dryRun = (bool)$input->getOption('dry-run');

        $base = $this->collectionFactory->create()->addFieldToFilter('state', Order::STATE_COMPLETE);
        if ($since !== null) {
            $base->addFieldToFilter('updated_at', ['gteq' => $since . ' 00:00:00']);
        }
        $total = min($limit ?? PHP_INT_MAX, (int)$base->getSize());
        $progress = new ProgressBar($output, $total);
        $progress->start();

        $counts = [];
        $seen = 0;
        for ($page = 1; $seen < $total; $page++) {
            $collection = $this->collectionFactory->create()->addFieldToFilter('state', Order::STATE_COMPLETE);
            if ($since !== null) {
                $collection->addFieldToFilter('updated_at', ['gteq' => $since . ' 00:00:00']);
            }
            $collection->setOrder('entity_id', 'ASC')->setPageSize(self::BATCH)->setCurPage($page);
            if ($collection->count() === 0) {
                break;
            }
            foreach ($collection as $order) {
                if ($seen >= $total) {
                    break 2;
                }
                $seen++;
                $updated = strtotime((string)$order->getUpdatedAt() . ' UTC') ?: null;
                $result = $this->enqueuer->enqueueBill($order, $updated, $dryRun);
                $counts[$result] = ($counts[$result] ?? 0) + 1;
                foreach ($order->getCreditmemosCollection() as $creditmemo) {
                    $returned = $this->enqueuer->enqueueReturn($creditmemo, $order, $dryRun);
                    $counts['return_' . $returned] = ($counts['return_' . $returned] ?? 0) + 1;
                }
                $progress->advance();
            }
        }
        $progress->finish();
        $output->writeln('');
        $output->writeln(($dryRun ? 'Dry run: nothing was queued. ' : '') . 'Looked at ' . $seen . ' orders.');
        $labels = [
            OrderEnqueuer::QUEUED => 'queued',
            OrderEnqueuer::EXISTS => 'already queued or sent',
            OrderEnqueuer::TOO_OLD => 'skipped, older than 6 days (the API takes bills up to 7 days old)',
            OrderEnqueuer::NOT_CONFIGURED => 'skipped, store view not configured',
            OrderEnqueuer::NOTHING_TO_EARN => 'skipped, no amount',
        ];
        foreach ($labels as $key => $label) {
            $output->writeln(sprintf('  %-60s %d', $label, $counts[$key] ?? 0));
        }
        $returns = $counts['return_' . OrderEnqueuer::QUEUED] ?? 0;
        $output->writeln(sprintf('  %-60s %d', 'returns queued', $returns));
        return Command::SUCCESS;
    }
}
