import { Link } from 'react-router'
import { Card, Empty, Button } from '../components/ui'

export function NotFound() {
  return (
    <Card>
      <Empty title="Page not found" action={<Link to="/dashboard"><Button variant="primary">Back to dashboard</Button></Link>}>
        The page you were looking for does not exist.
      </Empty>
    </Card>
  )
}
